"""empaquetado/construir.py: el programa no lleva cachés de datos (artículos, abstracts, GO, UniProt, HGNC...): GO y
HGNC los descarga el instalador y los artículos, cada ruta la primera vez; solo lleva el registro de respuestas del LLM, para no volver a pagar
preguntas ya respondidas (specs/caducidad-caches.md, ADR-006)."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "empaquetado"))
import construir  # noqa: E402

CACHES = ["go-basic.obo", "goa_human.gaf.gz", "cache_abstracts.json", "cache_epmc_busquedas.json",
          "cache_epmc_busquedas.json.fechas.json", "cache_gene2pubmed.json", "cache_mygene.json",
          "cache_nombres_proteina.json", "cache_uniprot.json", "cache_cell_ontology.json",
          "hgnc_inmunoglobulinas.json", "uniprot_inmunoglobulinas.json", "goa_human.gaf.gz.fecha", "llamadas_llm.jsonl"]


def test_solo_lleva_el_registro_del_llm(tmp_path):
    origen, destino = tmp_path / "data", tmp_path / "app" / "data"
    origen.mkdir()
    for nombre in CACHES:
        (origen / nombre).write_text(json.dumps({"x": 1}), encoding="utf-8")
    (origen / "respuestas_llm.jsonl").write_text('{"clave": ["v"]}\n', encoding="utf-8")
    construir.copiar_datos(origen, destino)
    assert sorted(p.name for p in destino.iterdir()) == ["respuestas_llm.jsonl"]
    assert (destino / "respuestas_llm.jsonl").read_text(encoding="utf-8") == '{"clave": ["v"]}\n'


def test_sin_registro_la_carpeta_queda_vacia(tmp_path):
    origen, destino = tmp_path / "data", tmp_path / "app" / "data"
    origen.mkdir()
    construir.copiar_datos(origen, destino)
    assert destino.is_dir() and not any(destino.iterdir())
