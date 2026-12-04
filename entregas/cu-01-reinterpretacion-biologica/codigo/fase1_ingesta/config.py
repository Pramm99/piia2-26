"""Configuración global: rutas, URLs y opciones. Es el único sitio que hay que editar para ajustar la ejecución."""
import os
import sys

# Rutas ancladas a esta carpeta (no al directorio desde el que se lanza el script)
DIR_FASE1 = os.path.dirname(os.path.abspath(__file__))           # codigo/fase1_ingesta
DIR_DATA = os.path.join(os.path.dirname(DIR_FASE1), "data")      # codigo/data

# --- Estudio (codigo/estudio.json, #51): tipo celular, tejido y Excels de entrada ---
sys.path.append(os.path.dirname(DIR_FASE1))  # estudio.py está en codigo/ (al final: los módulos de la Fase 1 mandan)
from estudio import leer_estudio  # noqa: E402

ESTUDIO = leer_estudio()
# Rutas enriquecidas con genes up («activadas») y down («suprimidas»); las de CIMUS están en codigo/tools_cimus/
EXCEL_ACTIVADAS = str(ESTUDIO.excel_activadas)
EXCEL_SUPRIMIDAS = str(ESTUDIO.excel_suprimidas)
SALIDA = os.path.join(DIR_FASE1, "fase1_dataset_abstracts.xlsx")

# --- Ficheros descargables (anotaciones GO) ---
GAF_FILE = os.path.join(DIR_DATA, "goa_human.gaf.gz")
GAF_URL = "https://current.geneontology.org/annotations/goa_human.gaf.gz"
OBO_FILE = os.path.join(DIR_DATA, "go-basic.obo")
OBO_URL = "https://purl.obolibrary.org/obo/go/go-basic.obo"
CACHE_FILE = os.path.join(DIR_DATA, "cache_abstracts.json")

# --- Claves y datos personales: codigo/.env (no se sube al repo; ver .env.example) ---
FICHERO_ENV = os.path.join(os.path.dirname(DIR_FASE1), ".env")


def _leer_env(ruta=FICHERO_ENV):
    """KEY=valor por línea; se ignoran comentarios y líneas vacías (mismo formato que fase2_inferencia/cliente.py)."""
    if not os.path.exists(ruta):
        return {}
    pares = {}
    with open(ruta, encoding="utf-8") as f:
        for linea in f:
            linea = linea.strip()
            if linea and not linea.startswith("#") and "=" in linea:
                k, v = linea.split("=", 1)
                pares[k.strip()] = v.strip().strip('"').strip("'")
    return pares


def _env(var):
    """Las variables de entorno del sistema mandan sobre .env; vacío -> None (no se envía)."""
    return os.environ.get(var) or _leer_env().get(var) or None


# --- APIs de abstracts ---
EPMC_API = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"
NCBI_URL = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi"
NCBI_EMAIL = _env("NCBI_EMAIL")      # buena práctica NCBI: un correo de contacto
NCBI_API_KEY = _env("NCBI_API_KEY")  # opcional: sube el límite a 10 req/s


def ncbi():
    """(correo, clave) de NCBI leídos en el momento: la interfaz los cambia en ⚙ → token-api sin reiniciar el
    puente y valen desde la siguiente ejecución. Las dos constantes de arriba son el valor al importar."""
    return _env("NCBI_EMAIL"), _env("NCBI_API_KEY")


# --- Caducidad de las cachés de artículos (specs/caducidad-caches.md) ---
# Las búsquedas de artículos (Europe PMC, gene2pubmed, GeneRIF) y los ficheros de GO se vuelven a descargar
# cuando tienen más de DIAS_CACHE días, por si han salido artículos nuevos. Se cambia en ⚙ → Caducidad de datos.
DIAS_CACHE_DEFECTO = 60
DIAS_CACHE_MIN, DIAS_CACHE_MAX = 1, 365
MENSAJE_SIN_CONEXION = ("Sin conexión a internet: esta ruta necesita artículos que no están en la caché o que "
                        "tienen más de {dias} días. Conéctate o sube los días en ⚙ → Caducidad de datos.")


def dias_validos(valor):
    """El número de días si `valor` es un entero (o un texto con un entero) entre DIAS_CACHE_MIN y DIAS_CACHE_MAX;
    si no, None."""
    if isinstance(valor, bool) or not isinstance(valor, (int, str)):
        return None
    try:
        dias = int(valor)
    except ValueError:
        return None
    return dias if DIAS_CACHE_MIN <= dias <= DIAS_CACHE_MAX else None


def dias_cache():
    """DIAS_CACHE leído en el momento (la interfaz lo cambia sin reiniciar el puente); si no es válido, el valor
    por defecto."""
    return dias_validos(_env("DIAS_CACHE") or "") or DIAS_CACHE_DEFECTO

# --- Filtro de inmunoglobulinas (lista HGNC, se descarga una vez) ---
HGNC_IG_FILE = os.path.join(DIR_DATA, "hgnc_inmunoglobulinas.json")
HGNC_IG_URL = 'https://rest.genenames.org/search/locus_type/"immunoglobulin gene"'
# Forman parte de la Ig completa pero su símbolo no empieza por IG (cadena J y componente secretor)
EXCEPCIONES_IG = {"JCHAIN", "PIGR"}

# --- Fuentes externas de PMIDs para los pares que el GAF deja sin PMID (fuentes/) ---
# Solo fuentes gratuitas: 1) frases curadas de NCBI GeneRIF (vía MyGene.info); 2) para los pares
# que sigan vacíos, búsqueda dirigida en Europe PMC. Los PMIDs se descargan con abstracts.py.
MYGENE_API = "https://mygene.info/v3/query"
MYGENE_CACHE = os.path.join(DIR_DATA, "cache_mygene.json")
EPMC_SEARCH_POST = "https://www.ebi.ac.uk/europepmc/webservices/rest/searchPOST"
EPMC_BUSQUEDAS_CACHE = os.path.join(DIR_DATA, "cache_epmc_busquedas.json")
EPMC_PROFUNDIDAD_CONSULTA = 2       # frases de la ruta en la consulta (la verificación usa todo el subárbol)
EPMC_FRASES_POR_CONSULTA = 80       # las rutas con más frases se reparten en varias consultas
EPMC_RESULTADOS_POR_CONSULTA = 25   # los más relevantes según Europe PMC
MAX_PMIDS_EXTERNOS_POR_PAR = 10     # límite de abstracts por par para no saturar al LLM
# 3) Para los pares que siguen vacíos: NCBI gene2pubmed + el MeSH de la ruta + «Humans» (fuentes/gene2pubmed.py).
# La consulta MeSH de cada ruta está en una tabla hecha a mano y versionada (#31).
NCBI_ELINK = "https://eutils.ncbi.nlm.nih.gov/entrez/eutils/elink.fcgi"
TABLA_GO_MESH = os.path.join(DIR_FASE1, "tabla_go_mesh.tsv")
GENE2PUBMED_CACHE = os.path.join(DIR_DATA, "cache_gene2pubmed.json")
MAX_PMIDS_GENE2PUBMED_POR_PAR = 3   # la fuente acierta en ~53 %: pocos artículos por par para no disparar las preguntas

# --- UniProt Swiss-Prot (función de la Ig completa) ---
UNIPROT_API = "https://rest.uniprot.org/uniprotkb/search"
UNIPROT_CACHE = os.path.join(DIR_DATA, "cache_uniprot.json")
# Nombres de la proteína (UniProt y MyGene «other_names»), solo para el filtro de mención (fuentes/nombres.py)
NOMBRES_CACHE = os.path.join(DIR_DATA, "cache_nombres_proteina.json")

# --- Función de la Ig completa (UniProt Swiss-Prot) ---
# Isotipos y piezas del complejo con función propia; el resto (segmentos V/D/J, cadenas κ/λ)
# usa el párrafo común de UniProt sobre la Ig completa
IG_FUNCION_PROPIA = {"IGHG1", "IGHG2", "IGHG3", "IGHG4", "IGHM", "IGHD", "IGHE",
                     "IGHA1", "IGHA2", "JCHAIN", "PIGR"}
IG_CON_SUBUNIDAD = {"IGHA1", "IGHA2"}  # la IgA secretora se describe en SUBUNIT
IG_GEN_PLANTILLA = "IGKC"              # de dónde sale el párrafo común si el gen no tiene entrada
IG_INICIO_PARRAFO = "Immunoglobulins, also known as antibodies"

# --- Triaje del signo GO (informe «Polaridad GO como signo directo», 2026-11-08) ---
# RO marca como deprecada la composición «regulates ∘ part_of»: una regulación por encima de
# un part_of no conserva el signo
CORTAR_REGULACION_TRAS_PART_OF = True
# Aristas is_a que generalizan demasiado: el signo que las cruza se pierde (hijo, padre)
ARISTAS_SIN_SIGNO = {
    ("GO:0050870", "GO:1903039"),  # positive regulation of T cell activation -> ... of leukocyte cell-cell adhesion
    ("GO:0050868", "GO:1903038"),  # negative regulation of T cell activation -> ... of leukocyte cell-cell adhesion
}
# En una ruta «positive/negative regulation of X», estar anotado a ella (o a un descendiente is_a)
# significa ejecutar esa regulación: +1 respecto a la ruta (estado P). En un proceso normal, participar
# no equivale a activar y sigue sin signo.
SIGNO_POR_PERTENENCIA_REGULACION = True
# Una ruta «regulation of X» sin dirección se trata como X: el signo de cada término de su subárbol se
# calcula respecto a X (+1 = el gen promueve X). Lo usan la Fase 1 (Polaridad_GO) y la Fase 2 (preguntas por el proceso núcleo).
SIN_DIRECCION_COMO_PROCESO = True
PROFUNDIDAD_MAX_ACEPTAR = 2  # a profundidad ≤2 con evidencia experimental no hubo errores en la auditoría
EVIDENCIAS_FILOGENETICAS = {"IBA", "IBD", "IKR", "IRD"}  # se descartan si contradicen a una experimental
# Tipos celulares de Cell Ontology compatibles con la célula del estudio: su término, sus ancestros y sus subtipos. Un
# occurs_in con otro CL describe el efecto en otra célula. Para otro tipo celular salen de OLS4, con caché
# (fuentes/cell_ontology.py); para NK se usa esta lista (OLS4, consultado el 2026-11-08), sin red. OLS4 da hoy 17
# subtipos más de NK que no aparecen en ningún occurs_in del GAF humano, así que el resultado es el mismo.
OLS4_API = "https://www.ebi.ac.uk/ols4/api/ontologies/cl/terms"
CELL_ONTOLOGY_CACHE = os.path.join(DIR_DATA, "cache_cell_ontology.json")
CL_NK = "CL:0000623"
CL_COMPATIBLES_NK = {
    "CL:0000623",
    # ancestros
    "CL:0000000", "CL:0000219", "CL:0000226", "CL:0000255", "CL:0000542", "CL:0000738",
    "CL:0000842", "CL:0000988", "CL:0001065", "CL:0001067", "CL:0002242",
    # subtipos
    "CL:0000823", "CL:0000824", "CL:0000937", "CL:0000938", "CL:0000939", "CL:0002338",
    "CL:0002343", "CL:0002344", "CL:2000054", "CL:4033071", "CL:4047101", "CL:4052028",
    "CL:4052051", "CL:4052052", "CL:4052053",
}
# Genes con función dual documentada: van siempre al LLM, sea cual sea el signo GO
PREFIJOS_VIGILANCIA = ("KIR", "KLRC", "KLRD", "NCR")
GENES_VIGILANCIA = {"HAVCR2", "LGALS9", "TIGIT", "PVR", "BST2", "XCL1", "CCR7"}

# --- Opciones del cruce ---
# True = propaga también por regulates / positively_regulates / negatively_regulates; False = solo is_a y part_of
PROPAGAR_REGULACION = True

# True = solo evidencia experimental; False = cualquier anotación con PMID (más abstracts)
SOLO_EXPERIMENTAL = False
EVIDENCIAS_EXPERIMENTALES = {"EXP", "IDA", "IPI", "IMP", "IGI", "IEP",
                             "HTP", "HDA", "HMP", "HGI", "HEP"}
