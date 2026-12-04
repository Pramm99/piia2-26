"""empaquetado/construir.py: el programa lleva las fechas reales de las cachés que caducan (specs/caducidad-caches.md).
Al instalar, los ficheros se descomprimen con la fecha del día: sin sus fechas, los datos viejos parecerían nuevos."""
import json
import os
import sys
from datetime import datetime
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "empaquetado"))
import construir  # noqa: E402


def _con_fecha(ruta: Path, contenido: str, dia: datetime):
    ruta.write_text(contenido, encoding="utf-8")
    os.utime(ruta, (dia.timestamp(), dia.timestamp()))


def test_empaqueta_las_fechas_de_las_caches(tmp_path):
    origen, destino = tmp_path / "data", tmp_path / "app" / "data"
    origen.mkdir()
    _con_fecha(origen / "cache_epmc_busquedas.json", json.dumps({"q": ["1"]}), datetime(2026, 11, 13, 12))
    _con_fecha(origen / "goa_human.gaf.gz", "gaf", datetime(2026, 10, 26, 12))
    _con_fecha(origen / "cache_uniprot.json", json.dumps({"IGHM": "x"}), datetime(2026, 11, 10, 12))
    construir.copiar_datos(origen, destino)
    fechas = json.loads((destino / "cache_epmc_busquedas.json.fechas.json").read_text(encoding="utf-8"))
    assert fechas == {"q": "2026-11-13"}
    assert (destino / "goa_human.gaf.gz.fecha").read_text(encoding="utf-8") == "2026-10-26"
    assert (destino / "cache_uniprot.json").exists() and not (destino / "cache_uniprot.json.fechas.json").exists()
    assert not (destino / "cache_gene2pubmed.json").exists()  # lo que falta no se inventa
