"""Caducidad de las cachés de artículos (specs/caducidad-caches.md), sin red."""
import json
import os
from datetime import date, datetime

import pytest
import requests

import config
import main
from fuentes import europepmc
from fuentes.cache import cargar_json, fichero_fechas, guardar_json

HOY = date(2026, 12, 4)


@pytest.fixture(autouse=True)
def sin_dias_en_env(monkeypatch):
    """Ni la variable del sistema ni codigo/.env: cada prueba fija DIAS_CACHE si lo necesita."""
    monkeypatch.delenv("DIAS_CACHE", raising=False)
    monkeypatch.setattr(config, "_leer_env", lambda *a, **k: {})


def _cache(tmp_path, datos, fechas=None, modificado=None):
    ruta = tmp_path / "cache.json"
    ruta.write_text(json.dumps(datos), encoding="utf-8")
    if fechas is not None:
        (tmp_path / "cache.json.fechas.json").write_text(json.dumps(fechas), encoding="utf-8")
    if modificado:
        t = datetime(modificado.year, modificado.month, modificado.day, 12).timestamp()
        os.utime(ruta, (t, t))
    return str(ruta)


def _fechas(ruta):
    return json.loads(open(fichero_fechas(ruta), encoding="utf-8").read())


def test_sin_caduca_no_cambia_nada(tmp_path):
    ruta = _cache(tmp_path, {"a": [1]}, modificado=date(2020, 1, 1))
    assert cargar_json(ruta) == {"a": [1]}
    assert not os.path.exists(fichero_fechas(ruta))


def test_quita_lo_de_mas_de_n_dias(tmp_path):
    ruta = _cache(tmp_path, {"a": [1], "b": [2]}, {"a": "2026-10-04", "b": "2026-10-05"})
    assert cargar_json(ruta, caduca=True, hoy=HOY) == {"b": [2]}  # "a" tiene 61 días; "b", 60


def test_claves_sin_fecha_toman_la_del_fichero(tmp_path):
    ruta = _cache(tmp_path, {"a": [1], "b": [2]}, modificado=date(2026, 10, 26))
    assert cargar_json(ruta, caduca=True, hoy=date(2026, 12, 24)) == {"a": [1], "b": [2]}  # 59 días
    assert _fechas(ruta) == {"a": "2026-10-26", "b": "2026-10-26"}
    assert cargar_json(ruta, caduca=True, hoy=date(2026, 12, 26)) == {}  # 61 días


def test_guardar_pone_hoy_a_lo_nuevo_y_conserva_lo_caducado(tmp_path):
    """Lo caducado no se borra del disco: solo se vuelve a buscar. Si no se pudo (sin red), sigue ahí con su fecha
    vieja, y subir los días en ⚙ lo recupera."""
    ruta = _cache(tmp_path, {"a": [1], "b": [2]}, {"a": "2026-10-04", "b": "2026-10-05"})
    cache = cargar_json(ruta, caduca=True, hoy=HOY)
    cache["c"] = [3]
    guardar_json(cache, ruta, caduca=True, hoy=HOY)
    assert _fechas(ruta) == {"a": "2026-10-04", "b": "2026-10-05", "c": "2026-12-04"}
    assert json.loads(open(ruta, encoding="utf-8").read()) == {"a": [1], "b": [2], "c": [3]}


def test_lo_caducado_que_se_vuelve_a_descargar_lleva_la_fecha_de_hoy(tmp_path):
    ruta = _cache(tmp_path, {"a": [1], "b": [2]}, {"a": "2026-10-01", "b": "2026-12-01"})
    cache = cargar_json(ruta, caduca=True, hoy=HOY)
    assert cache == {"b": [2]}
    cache["a"] = [9]  # la fuente lo ha vuelto a descargar
    guardar_json(cache, ruta, caduca=True, hoy=HOY)
    assert _fechas(ruta) == {"a": "2026-12-04", "b": "2026-12-01"}
    assert cargar_json(ruta, caduca=True, hoy=HOY) == {"a": [9], "b": [2]}  # no se vuelve a descargar


def test_sin_red_no_se_borra_lo_caducado(tmp_path, monkeypatch):
    monkeypatch.setattr(europepmc, "configurar_sesion", lambda: _SinRed())
    monkeypatch.setattr(europepmc.time, "sleep", lambda s: None)
    ruta = _cache(tmp_path, {"q1": ["1"], "q2": ["2"]}, {"q1": "2026-01-01", "q2": "2026-01-01"})
    with pytest.raises(requests.exceptions.ConnectionError):
        europepmc.buscar(["q1"], destino=ruta)
    assert json.loads(open(ruta, encoding="utf-8").read()) == {"q1": ["1"], "q2": ["2"]}
    monkeypatch.setenv("DIAS_CACHE", "365")
    assert europepmc.buscar(["q1"], destino=ruta) == {"q1": ["1"]}  # subir los días lo recupera, sin red


def test_la_fase2_lee_mygene_sin_caducidad(tmp_path, monkeypatch):
    """La Fase 2 solo lee los alias de MyGene: no vuelve a descargarlos (no necesita red y no cambia la huella)."""
    import pandas as pd
    from fase2_inferencia import casos
    from fuentes import generif
    ruta = _cache(tmp_path, {"CD7": {"Nombre": "CD7 molecule", "Alias": ["GP40"], "GeneRIF": []}},
                  {"CD7": "2020-01-01"})
    monkeypatch.setattr(generif, "configurar_sesion", lambda: _SinRed())
    assert generif.datos_mygene(["CD7"], ruta, caduca=False)["CD7"]["Alias"] == ["GP40"]
    llamadas = []
    monkeypatch.setattr(casos, "datos_mygene", lambda genes, **k: llamadas.append(k) or
                        {g: {"Nombre": "", "Alias": [], "GeneRIF": []} for g in genes})
    monkeypatch.setattr(casos, "nombres_proteina", lambda genes: {g: [] for g in genes})
    monkeypatch.setattr(casos, "nombres_utiles", lambda d: d)
    casos.construir_casos_y_cerrados(pd.DataFrame({"Gen": ["CD7"], "Abstract": [""]}))
    assert llamadas == [{"caduca": False}]


def test_fechas_corruptas_no_fallan(tmp_path):
    ruta = _cache(tmp_path, {"a": [1]}, modificado=date(2026, 12, 1))
    with open(fichero_fechas(ruta), "w", encoding="utf-8") as f:
        f.write("{roto")
    assert cargar_json(ruta, caduca=True, hoy=HOY) == {"a": [1]}
    assert _fechas(ruta) == {"a": "2026-12-01"}


def test_respeta_los_dias_de_la_configuracion(tmp_path, monkeypatch):
    monkeypatch.setenv("DIAS_CACHE", "10")
    ruta = _cache(tmp_path, {"a": [1], "b": [2]}, {"a": "2026-11-23", "b": "2026-11-24"})
    assert cargar_json(ruta, caduca=True, hoy=HOY) == {"b": [2]}


@pytest.mark.parametrize("valor", ["treinta", "0", "-5", "", "400", "12.5"])
def test_dias_cache_valores_no_validos(monkeypatch, valor):
    monkeypatch.setenv("DIAS_CACHE", valor)
    assert config.dias_cache() == 60


def test_dias_cache_por_defecto_y_valido(monkeypatch):
    assert config.dias_cache() == config.DIAS_CACHE_DEFECTO == 60
    monkeypatch.setenv("DIAS_CACHE", "30")
    assert config.dias_cache() == 30


class _SinRed:
    def post(self, *a, **k):
        raise requests.exceptions.ConnectionError("sin red")


def test_europepmc_no_se_traga_la_falta_de_conexion(tmp_path, monkeypatch):
    monkeypatch.setattr(europepmc, "configurar_sesion", lambda: _SinRed())
    monkeypatch.setattr(europepmc.time, "sleep", lambda s: None)
    destino = str(tmp_path / "epmc.json")
    with pytest.raises(requests.exceptions.ConnectionError):
        europepmc.buscar(["q1"], destino=destino)


def test_sin_conexion_da_mensaje_claro(monkeypatch):
    def sin_red(*a, **k):
        raise requests.exceptions.ConnectionError("sin red")

    monkeypatch.setattr(main, "leer_entrada", lambda: None)
    monkeypatch.setattr(main, "descargar_archivo", sin_red)
    with pytest.raises(RuntimeError, match="Sin conexión a internet") as e:
        main.ejecutar_fase_1()
    assert "⚙ → Caducidad de datos" in str(e.value) and "60 días" in str(e.value)
