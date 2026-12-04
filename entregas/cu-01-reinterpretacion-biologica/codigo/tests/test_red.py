"""Spec de ingesta: reintentos con espera exponencial de la sesión HTTP común."""
from urllib3.util.retry import RequestHistory

import red
from red import configurar_sesion


def test_reintentos_con_espera_exponencial():
    r = configurar_sesion().get_adapter("https://www.ebi.ac.uk").max_retries
    assert r.total == 5 and r.backoff_factor == 1
    assert set(r.status_forcelist) == {429, 500, 502, 503, 504}
    assert {"GET", "POST"} <= set(r.allowed_methods)
    assert r.respect_retry_after_header

    fallo = RequestHistory("GET", "https://www.ebi.ac.uk", None, 503, None)
    esperas = [r.new(history=(fallo,) * n).get_backoff_time() for n in range(1, 6)]
    assert esperas == [0, 2, 4, 8, 16]


class _Descarga:
    def __init__(self, trozos):
        self.trozos = trozos

    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False

    def raise_for_status(self):
        pass

    def iter_content(self, chunk_size):
        yield from self.trozos


def test_descarga_atomica_y_una_sola_vez(tmp_path, monkeypatch):
    urls = []
    monkeypatch.setattr(red.requests, "get", lambda url, **k: urls.append(url) or _Descarga([b"ab", b"cd"]))
    destino = tmp_path / "sub" / "go-basic.obo"
    red.descargar_archivo("https://ejemplo/go-basic.obo", str(destino))
    assert destino.read_bytes() == b"abcd" and not (tmp_path / "sub" / "go-basic.obo.tmp").exists()
    red.descargar_archivo("https://ejemplo/go-basic.obo", str(destino))  # ya existe: no se descarga otra vez
    assert urls == ["https://ejemplo/go-basic.obo"]


def test_descarga_cortada_no_deja_fichero(tmp_path, monkeypatch):
    class _Cortada(_Descarga):
        def iter_content(self, chunk_size):
            yield b"medio"
            raise ConnectionError("cortada")

    monkeypatch.setattr(red.requests, "get", lambda url, **k: _Cortada([]))
    destino = tmp_path / "goa_human.gaf.gz"
    try:
        red.descargar_archivo("https://ejemplo/goa", str(destino))
    except ConnectionError:
        pass
    assert not destino.exists()  # solo queda el .tmp, que la siguiente ejecución sobrescribe


def test_progreso_avisa_con_porcentaje_y_tiempo(monkeypatch, capsys):
    reloj = iter([0, 5, 30, 60, 90, 120])  # inicio y un instante por cada llamada a avanzar
    monkeypatch.setattr(red.time, "monotonic", lambda: next(reloj))
    p = red.Progreso("Europe PMC (abstracts)", 400, paso=25, cada_s=10)
    p.avanzar(40)   # 10 %: no cruza el 25 %
    p.avanzar(100)  # 25 %, a los 30 s
    p.avanzar(120)  # 30 %: no cruza el 50 %
    p.avanzar(300)  # 75 %: salta el 50 y el 75
    p.avanzar(400)  # fin
    lineas = capsys.readouterr().out.splitlines()
    assert lineas == [
        "   ⏳ Europe PMC (abstracts): 100/400 (25 %) · 0 min 30 s · quedan ~1 min 30 s",
        "   ⏳ Europe PMC (abstracts): 300/400 (75 %) · 1 min 30 s · quedan ~0 min 30 s",
        "   ⏳ Europe PMC (abstracts): 400/400 (100 %) · 2 min 00 s",
    ]


def test_progreso_no_avisa_en_una_descarga_corta(monkeypatch, capsys):
    reloj = iter([0, 1, 2, 3])
    monkeypatch.setattr(red.time, "monotonic", lambda: next(reloj))
    p = red.Progreso("NCBI (abstracts)", 300)
    for hechos in (100, 200, 300):
        p.avanzar(hechos)
    assert capsys.readouterr().out == ""


def test_descarga_otra_vez_si_caduco(tmp_path, monkeypatch):
    from datetime import date
    urls = []
    monkeypatch.setattr(red.requests, "get", lambda url, **k: urls.append(url) or _Descarga([b"nuevo"]))
    destino = tmp_path / "goa_human.gaf.gz"
    destino.write_bytes(b"viejo")
    (tmp_path / "goa_human.gaf.gz.fecha").write_text("2026-10-01", encoding="utf-8")
    red.descargar_archivo("https://ejemplo/goa", str(destino), 60, hoy=date(2026, 12, 4))  # 64 días
    assert urls == ["https://ejemplo/goa"] and destino.read_bytes() == b"nuevo"
    assert (tmp_path / "goa_human.gaf.gz.fecha").read_text(encoding="utf-8") == "2026-12-04"


def test_no_descarga_si_es_reciente(tmp_path, monkeypatch):
    from datetime import date
    urls = []
    monkeypatch.setattr(red.requests, "get", lambda url, **k: urls.append(url) or _Descarga([b"nuevo"]))
    destino = tmp_path / "go-basic.obo"
    destino.write_bytes(b"viejo")
    (tmp_path / "go-basic.obo.fecha").write_text("2026-11-20", encoding="utf-8")
    red.descargar_archivo("https://ejemplo/obo", str(destino), 60, hoy=date(2026, 12, 4))
    assert urls == [] and destino.read_bytes() == b"viejo"


def test_sin_fecha_usa_la_del_fichero(tmp_path, monkeypatch):
    import os
    from datetime import date, datetime
    urls = []
    monkeypatch.setattr(red.requests, "get", lambda url, **k: urls.append(url) or _Descarga([b"nuevo"]))
    destino = tmp_path / "go-basic.obo"
    destino.write_bytes(b"viejo")
    t = datetime(2026, 10, 26, 12).timestamp()
    os.utime(destino, (t, t))
    red.asegurar_fecha(str(destino))
    assert (tmp_path / "go-basic.obo.fecha").read_text(encoding="utf-8") == "2026-10-26"
    red.descargar_archivo("https://ejemplo/obo", str(destino), 60, hoy=date(2026, 12, 24))  # 59 días
    assert urls == []


def test_progreso_avisa_al_puente_de_cada_avance(monkeypatch):
    """La interfaz enseña cuánto falta de las descargas largas: Progreso llama a red.al_avanzar en cada avance."""
    avisos = []
    monkeypatch.setattr(red, "al_avanzar", lambda *a: avisos.append(a))
    reloj = iter([0, 4, 10])
    monkeypatch.setattr(red.time, "monotonic", lambda: next(reloj))
    p = red.Progreso("Europe PMC (abstracts)", 100)
    p.avanzar(40)
    p.avanzar(100)
    assert avisos == [("Europe PMC (abstracts)", 40, 100, 4), ("Europe PMC (abstracts)", 100, 100, 10)]


def test_la_fase1_anuncia_su_ultima_etapa(monkeypatch):
    etapas = []
    monkeypatch.setattr(red, "al_etapa", etapas.append)
    red.anunciar_etapa("abstracts_finales")
    monkeypatch.setattr(red, "al_etapa", None)
    red.anunciar_etapa("abstracts_finales")  # sin nadie escuchando, no pasa nada
    assert etapas == ["abstracts_finales"]
