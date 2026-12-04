"""Datos que no dependen de la ruta (OBO, GAF y lista de inmunoglobulinas de HGNC), descargados al instalar para que
la primera ruta no los espere: `PathwayPulse.exe --preparar-datos` (empaquetado/lanzador.py), que lanza el
instalador después de copiar el programa (empaquetado/instalador.py). Sin red."""
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "empaquetado"))
import config  # noqa: E402
import inmunoglobulinas  # noqa: E402
import instalador  # noqa: E402
import lanzador  # noqa: E402
import red  # noqa: E402


def test_preparar_datos_descarga_go_y_la_lista_de_inmunoglobulinas(monkeypatch):
    descargas, listas = [], []
    monkeypatch.setattr(red, "descargar_archivo", lambda url, destino, dias=None: descargas.append((url, destino, dias)))
    monkeypatch.setattr(inmunoglobulinas, "cargar_lista_ig", lambda *a, **k: listas.append(1) or {"IGHM"})
    monkeypatch.setattr(config, "dias_cache", lambda: 60)
    lanzador.preparar_datos()
    assert descargas == [(config.OBO_URL, config.OBO_FILE, 60), (config.GAF_URL, config.GAF_FILE, 60)]
    assert listas == [1]


def _run(codigo=0, excepcion=None):
    llamadas = []

    def run(orden, **k):
        llamadas.append((orden, k))
        if excepcion:
            raise excepcion
        return subprocess.CompletedProcess(orden, codigo)
    return run, llamadas


def test_el_instalador_lanza_el_programa_para_preparar_los_datos(tmp_path, monkeypatch):
    run, llamadas = _run(0)
    monkeypatch.setattr(instalador.subprocess, "run", run)
    assert instalador.preparar_datos(tmp_path) is True
    orden, k = llamadas[0]
    assert orden == [str(tmp_path / instalador.EXE_APP), "--preparar-datos"] and k["cwd"] == str(tmp_path)
    assert k["timeout"] >= 300


def test_sin_red_el_instalador_sigue(tmp_path, monkeypatch):
    for run, _ in (_run(1), _run(excepcion=subprocess.TimeoutExpired("x", 1)), _run(excepcion=OSError("bloqueado"))):
        monkeypatch.setattr(instalador.subprocess, "run", run)
        assert instalador.preparar_datos(tmp_path) is False
