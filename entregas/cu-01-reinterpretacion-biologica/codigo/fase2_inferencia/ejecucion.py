"""Ejecución de las preguntas con uno o varios modelos, reanudable (ADR-004).

Para cada pregunta y cada modelo: si la clave ya está en el registro, se vuelve a validar su respuesta cruda
(0 llamadas: un cambio del validador o de la composición del signo no obliga a llamar otra vez); si no, se
llama, se valida (respuesta.py) y se añade al registro en ese momento. Si un modelo no responde tras los
reintentos (ErrorTransitorio), sus preguntas quedan PENDIENTES y ese modelo deja de llamarse en esta ejecución:
casi siempre es el límite diario del plan gratuito, y seguir solo gastaría reintentos. La siguiente ejecución
retoma justo lo pendiente. Antes de rendirse por cupo, el cliente ya ha probado todas las claves de su proveedor
(cliente.py); el resumen guarda por qué se detuvo cada modelo (Resumen.motivos).

Las preguntas que le faltan a algún modelo se agrupan por gen y se trocean con el presupuesto
por llamada más pequeño de los modelos (prompt.trocear_por_gen), para que todos reciban la misma agrupación.
A cada modelo se le envían solo las preguntas del grupo que le faltan; cada una se registra y se valida sola.
Una pregunta que el modelo se salta queda pendiente; si la salida se corta por max_completion_tokens, la lista
se parte en dos y se repite.

El secundario es solo un respaldo (solo_respaldo=True, por defecto; decisión del 2026-11-12): recibe y aporta
únicamente las preguntas que el principal no ha respondido (cupo agotado) o respondió con un JSON que no vale
(resultados.elegir). Una respuesta suya que esté en el registro para una pregunta que el principal sí respondió
no se usa. Con solo_respaldo=False (opción --contraste) responde a todo y se contrastan los dos modelos.

El resumen cuenta los tokens de cada modelo, incluidos los servidos de la caché del proveedor y los de
razonamiento, cuando el proveedor los da (`usage.prompt_tokens_details.cached_tokens`,
`usage.completion_tokens_details.reasoning_tokens`).
"""
import time
from dataclasses import dataclass, field
from typing import Dict, List, Optional, Sequence

from .cliente import ErrorTransitorio
from .esquema import PromptLista, PromptLLM
from .prompt import construir_prompt_lista, trocear_por_gen
from .registro import Registro, clave
from .respuesta import repartir_lista, validar_respuesta


@dataclass
class ResultadoCaso:
    prompt: PromptLLM
    salidas: Dict[str, Optional[Dict]] = field(default_factory=dict)  # modelo -> salida validada (None = pendiente)


@dataclass
class Resumen:
    llamadas: int = 0
    reutilizadas: int = 0
    pendientes: int = 0
    agotados: List[str] = field(default_factory=list)
    motivos: Dict[str, str] = field(default_factory=dict)  # modelo agotado -> cupo | clave | sin_clave | fallo
    cortadas: int = 0                 # llamadas con la salida cortada (finish_reason "length")
    tokens: Dict[str, Dict[str, int]] = field(default_factory=dict)  # modelo -> entrada/salida/cache/razonamiento


# Si alguien quiere seguir el avance (el puente de la Fase 4, para estimar lo que falta), pone aquí una función
# (etiqueta, hechos, total, segundos) a la que se avisa al empezar y tras cada grupo (una llamada por gen) que el
# principal tiene que responder; los grupos que ya están en el registro no cuentan
al_avanzar = None


def _sumar_tokens(resumen: Resumen, modelo: str, meta: Dict) -> None:
    u = meta.get("tokens") or {}
    t = resumen.tokens.setdefault(modelo, {"entrada": 0, "salida": 0, "cache": 0, "razonamiento": 0})
    t["entrada"] += u.get("prompt_tokens") or 0
    t["salida"] += u.get("completion_tokens") or 0
    t["cache"] += (u.get("prompt_tokens_details") or {}).get("cached_tokens") or 0
    t["razonamiento"] += (u.get("completion_tokens_details") or {}).get("reasoning_tokens") or 0
    if meta.get("fin") == "length":
        resumen.cortadas += 1


def ejecutar(prompts: Sequence[PromptLLM], clientes: Sequence, registro: Optional[Registro] = None,
             cada: int = 25, solo_respaldo: bool = True) -> (List[ResultadoCaso], Resumen):
    """prompts: preguntas sueltas de una sola versión del prompt; se envían por gen.
    clientes: objetos con `.cfg` (nombre, presupuesto_llamada) y `.completar(lista)` (ClienteOpenAICompatible
    o ClienteSimulado)."""
    registro = registro if registro is not None else Registro()
    if len({p.version for p in prompts}) > 1:
        raise ValueError("No se pueden mezclar preguntas de versiones distintas")
    return _ejecutar_por_gen(prompts, clientes, registro, cada, solo_respaldo)


def _llamar_lista(cli, lista: PromptLista, registro: Registro, resumen: Resumen) -> None:
    """Una llamada por gen. Si la salida se corta y hay más de una pregunta, la
    llamada queda en el registro de llamadas (para auditoría, sin respuestas) y la lista se parte en dos."""
    nombre, n = cli.cfg.nombre, len(lista.preguntas)
    r = cli.completar(lista)  # ErrorTransitorio sube hasta _ejecutar_por_gen
    resumen.llamadas += 1
    _sumar_tokens(resumen, nombre, r.meta)
    if r.meta.get("fin") == "length" and n > 1:
        registro.anadir_lista(lista, nombre, r.texto, r.meta, [None] * n, [None] * n)
        for parte in (lista.preguntas[:n // 2], lista.preguntas[n // 2:]):
            _llamar_lista(cli, construir_prompt_lista(parte), registro, resumen)
        return
    crudos = repartir_lista(lista, r.texto)
    salidas = [None if c is None else validar_respuesta(p, c) for p, c in zip(lista.preguntas, crudos)]
    registro.anadir_lista(lista, nombre, r.texto, r.meta, crudos, salidas)


def _principal_valido(p: PromptLLM, principal: str, registro: Registro) -> bool:
    linea = registro.get(clave(p, principal))
    return linea is not None and "json_invalido" not in validar_respuesta(p, linea["respuesta_cruda"])["motivos"]


def _ejecutar_por_gen(preguntas: Sequence[PromptLLM], clientes: Sequence, registro: Registro,
                      cada: int, solo_respaldo: bool = False) -> (List[ResultadoCaso], Resumen):
    resumen, agotados = Resumen(), set()
    principal = clientes[0].cfg.nombre
    # Como respaldo, el secundario solo hace falta donde el principal no tiene una respuesta válida
    hace_falta = (lambda p, cli: cli.cfg.nombre == principal or not _principal_valido(p, principal, registro))         if solo_respaldo else (lambda p, cli: True)
    resumen.reutilizadas = sum(clave(p, c.cfg.nombre) in registro for p in preguntas for c in clientes)
    faltan_a_alguno = [p for p in preguntas if any(clave(p, c.cfg.nombre) not in registro for c in clientes)]
    presupuesto = min(c.cfg.presupuesto_llamada for c in clientes)
    grupos = trocear_por_gen(faltan_a_alguno, presupuesto) if faltan_a_alguno else []
    con_llamada = [g for g in grupos if any(clave(p, principal) not in registro for p in g.preguntas)]
    hechos, inicio = 0, time.monotonic()
    if al_avanzar is not None and con_llamada:
        al_avanzar("LLM", 0, len(con_llamada), 0.0)
    for i, grupo in enumerate(grupos, 1):
        llama = any(g is grupo for g in con_llamada)
        for cli in clientes:
            nombre = cli.cfg.nombre
            faltan = [p for p in grupo.preguntas if clave(p, nombre) not in registro and hace_falta(p, cli)]
            if not faltan or nombre in agotados:
                continue
            lista = grupo if len(faltan) == len(grupo.preguntas) else construir_prompt_lista(faltan)
            try:
                _llamar_lista(cli, lista, registro, resumen)
            except ErrorTransitorio as e:
                print(f"⏸️ {e}. Las preguntas que faltan de {nombre} quedan pendientes para la próxima ejecución.")
                agotados.add(nombre)
                resumen.motivos[nombre] = getattr(e, "motivo", "fallo")
        if llama:
            hechos += 1
            if al_avanzar is not None:
                al_avanzar("LLM", hechos, len(con_llamada), time.monotonic() - inicio)
        if cada and i % cada == 0:
            print(f"   {i}/{len(grupos)} grupos | llamadas {resumen.llamadas} | reutilizadas {resumen.reutilizadas}")

    resultados = []
    for p in preguntas:
        res = ResultadoCaso(p)
        for cli in clientes:
            # Como respaldo, el secundario no cuenta donde el principal respondió, aunque esté en el registro
            linea = registro.get(clave(p, cli.cfg.nombre)) if hace_falta(p, cli) else None
            res.salidas[cli.cfg.nombre] = validar_respuesta(p, linea["respuesta_cruda"]) if linea else None
            resumen.pendientes += linea is None and hace_falta(p, cli)
        resultados.append(res)
    resumen.agotados = sorted(agotados)
    return resultados, resumen
