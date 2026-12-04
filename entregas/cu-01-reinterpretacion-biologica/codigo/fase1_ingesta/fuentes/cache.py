"""Caché JSON en disco con escritura atómica, común a todas las fuentes.

Las cachés que dicen qué artículos hay (caduca=True) guardan al lado, en `<caché>.fechas.json`, la fecha de
descarga de cada clave. Al cargarlas se quita lo que tiene más de config.dias_cache() días y la fuente, que
descarga lo que falta, lo vuelve a buscar (specs/caducidad-caches.md). Las claves sin fecha toman la del fichero.
"""
import json
import os
from datetime import date

from config import dias_cache


def fichero_fechas(ruta):
    return ruta + ".fechas.json"


def _leer(ruta):
    with open(ruta, encoding="utf-8") as f:
        return json.load(f)


def _escribir(datos, ruta):
    os.makedirs(os.path.dirname(ruta) or ".", exist_ok=True)
    tmp = ruta + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(datos, f, ensure_ascii=False)
    os.replace(tmp, ruta)


def _es_fecha(valor):
    try:
        date.fromisoformat(valor)
        return True
    except (TypeError, ValueError):
        return False


def _fechas(ruta):
    """{clave: "AAAA-MM-DD"}; un fichero de fechas ausente o roto, o una fecha que no lo es, cuentan como sin fecha."""
    try:
        fechas = _leer(fichero_fechas(ruta))
    except (OSError, ValueError):
        return {}
    return {k: v for k, v in fechas.items() if _es_fecha(v)} if isinstance(fechas, dict) else {}


def asegurar_fechas(ruta):
    """Pone la fecha de modificación de la caché a las claves que no tienen fecha (las de antes de la caducidad).
    Lo usa también el empaquetado: al instalar, los ficheros se descomprimen con la fecha del día."""
    if not os.path.exists(ruta):
        return
    datos, fechas = _leer(ruta), _fechas(ruta)
    modificado = date.fromtimestamp(os.path.getmtime(ruta)).isoformat()
    completas = {k: fechas.get(k, modificado) for k in datos}
    try:
        en_disco = _leer(fichero_fechas(ruta))
    except (OSError, ValueError):
        en_disco = None
    if completas != en_disco:  # faltaba, estaba roto o no cuadra con las claves de la caché
        _escribir(completas, fichero_fechas(ruta))


def cargar_json(ruta, defecto=None, caduca=False, hoy=None):
    if not os.path.exists(ruta):
        return {} if defecto is None else defecto
    if not caduca:
        return _leer(ruta)
    asegurar_fechas(ruta)
    hoy, dias, fechas = hoy or date.today(), dias_cache(), _fechas(ruta)
    return {k: v for k, v in _leer(ruta).items() if (hoy - date.fromisoformat(fechas[k])).days <= dias}


def guardar_json(datos, ruta, caduca=False, hoy=None):
    if caduca:  # antes que la caché: si se corta entre los dos, las claves nuevas quedan con la fecha de hoy
        fechas, hoy = _fechas(ruta), (hoy or date.today()).isoformat()
        _escribir({k: fechas.get(k, hoy) for k in datos}, fichero_fechas(ruta))
    _escribir(datos, ruta)
