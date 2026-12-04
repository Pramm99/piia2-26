# Caducidad de las cachés de artículos

## Para qué
Las cachés de la Fase 1 guardan qué artículos tiene cada gen y cada ruta. Las fuentes cambian: salen artículos nuevos y GO añade anotaciones. Sin caducidad, el programa repite para siempre la lista de artículos del día en que se descargó. Con ella, los datos de más de N días se descartan y se vuelven a buscar. **N = 60 por defecto (dos meses).** El usuario puede cambiarlo, bajo su responsabilidad, en ⚙, debajo de las claves de API.

## Objetivos
* Los datos que dicen **qué artículos hay** caducan a los N días y se vuelven a descargar en la siguiente ejecución que los necesite.
* N se cambia desde ⚙ → token-api, en una sección nueva debajo de NCBI, con un aviso: más días significa que pueden faltar artículos recientes.
* La línea de comandos (`fase1_ingesta/main.py`) usa el mismo N que la interfaz.

## Fuera de alcance
* **El registro de respuestas del LLM no caduca.** Cada respuesta está ligada al texto exacto del abstract (huella del prompt, ADR-004). Si el texto cambia, ya se vuelve a preguntar. Borrarlo gastaría cupo para obtener las mismas respuestas.
* No hay botón de «buscar artículos nuevos ya». Bajar N a 1 en ⚙ hace lo mismo.
* No se muestra en el resultado la fecha de los datos de la ruta.

## Qué caduca y qué no
| Caduca a los N días | No caduca |
|---|---|
| `cache_epmc_busquedas.json` (PMIDs de cada búsqueda en Europe PMC) | `cache_abstracts.json` (texto de cada PMID, que casi nunca cambia) |
| `cache_gene2pubmed.json` (PMIDs de cada gen y ruta) | `cache_uniprot.json`, `cache_nombres_proteina.json`, `cache_cell_ontology.json`, `hgnc_inmunoglobulinas.json` (nombres y funciones, no artículos) |
| `cache_mygene.json` (GeneRIF: PMIDs de cada gen; alias y nombre) | `respuestas_llm.jsonl` y `llamadas_llm.jsonl` |
| `goa_human.gaf.gz` y `go-basic.obo` (anotaciones de GO con sus PMIDs), por la fecha del fichero | |

## Diseño
* **Fecha de cada dato:** `fuentes/cache.py` guarda junto a cada caché que caduca un fichero `<caché>.fechas.json` con la fecha de descarga de cada clave. Al cargar, quita las claves con más de N días. Al guardar, pone la fecha de hoy a las claves nuevas. Como todas las fuentes descargan lo que falta en la caché, lo caducado se vuelve a buscar sin cambiar cada fuente. Las claves sin fecha (las de una caché anterior a la caducidad) toman la fecha de modificación del fichero. Caduca lo que tiene **más** de N días.
* **GAF y OBO:** `red.descargar_archivo` los vuelve a descargar si su descarga, apuntada en `<fichero>.fecha` (o, si falta, la fecha de modificación), tiene más de N días ([ADR-002](../decisions/adr-002-europe-pmc-api.md)).
* **Dónde vive N:** `DIAS_CACHE` en `codigo/.env`, igual que el correo de NCBI (no es secreto, pero es configuración de quien usa el programa). Se lee en cada ejecución (`config.dias_cache()`). Si no está o no es un entero de 1 a 365, vale 60.
* **Puente e interfaz:** `GET /claves` devuelve los días (`cache`) y `POST /claves` con `{"proveedor": "cache", "accion": "guardar", "dias": n}` los cambia, como con NCBI. En ⚙ → token-api, debajo de NCBI, aparece «Caducidad de los artículos» con los días, el aviso y un campo para cambiarlos.
* **Sin internet:** si la ruta necesita descargar algo (datos nuevos o caducados), la Fase 1 para con «Sin conexión a internet: esta ruta necesita artículos que no están en la caché o que tienen más de N días. Conéctate o sube los días en ⚙ → token-api.» en vez de seguir con menos artículos. Las fuentes guardan antes lo ya descargado.
* **Programa de escritorio:** `empaquetado/construir.py` copia junto a cada caché y fichero que caduca su fichero de fechas, con las fechas reales; al instalar, los ficheros se descomprimen con la fecha del día y, sin ellas, los datos viejos parecerían nuevos.

## Alternativas
* **A. Caducidad automática fija:** simple, pero el usuario no la controla. Por ejemplo, no podría alargarla para una demo.
* **B. Solo a demanda (fecha y botón):** nada caduca solo y depende de que alguien se acuerde de actualizar.
* **C. Automática a los 60 días y configurable en ⚙** (elegida por el equipo el 2026-12-04): actualizada por defecto, con control del usuario bajo su responsabilidad.

## Consecuencias que hay que tener en cuenta
* **El programa ya repartido y la presentación.** Las búsquedas que lleva son del 10-13/11 y caducan a partir del 10-13/01, después de la presentación (semana del 14/12). Los ficheros de GO son del 26/10 y caducan a partir del 26/12. Pasada esa fecha, o se suben los días en ⚙ o cada ruta tardará unos 10 min y pedirá clave del LLM para los artículos nuevos. El programa que ya tiene Miguel no cambia: no tiene esta versión.
* **Los KPI «con cachés» (unos 8 s) solo valen dentro de los N días.** Pasado ese tiempo, la ejecución cuesta como en frío.
* **Reproducibilidad:** dos ejecuciones separadas más de N días pueden elegir PMIDs distintos (ADR-002). Es justo lo que se busca.

## Criterios de aceptación
* [x] ✅ **Caduca lo de más de N días** (`tests/test_cache.py`): con 60 días, una clave de hace 61 se descarta y una de hace 60 se queda; al guardar, las nuevas llevan la fecha de hoy y las que ya no están salen del fichero de fechas.
* [x] ✅ **Claves sin fecha y ficheros de fechas rotos** (`tests/test_cache.py`): toman la fecha de modificación de la caché, sin fallar.
* [x] ✅ **N mal escrito** (`tests/test_cache.py`): «treinta», 0, −5, vacío, 400 o 12.5 dan 60.
* [x] ✅ **GAF y OBO** (`tests/test_red.py`): con una descarga de hace 64 días se vuelven a descargar y se apunta la fecha de hoy; con una de hace 14, no.
* [x] ✅ **Sin internet** (`tests/test_cache.py`): Europe PMC no se traga la falta de conexión y la Fase 1 para con el mensaje, que nombra los días y ⚙ → token-api.
* [x] ✅ **⚙ → token-api** (`tests/test_puente_claves.py`; a mano con el puente, 04/12): 60 por defecto; guardar 90 escribe `DIAS_CACHE=90` sin tocar el resto del `.env` y la Fase 1 lo lee sin reiniciar; 0, 366, un texto o un decimal se rechazan; si `DIAS_CACHE` está en el entorno del sistema, no se puede cambiar; desde otra web, 403.
* [x] ✅ **Programa de escritorio** (`tests/test_construir.py`): lleva `cache_epmc_busquedas.json.fechas.json` y `goa_human.gaf.gz.fecha` con las fechas de los ficheros originales.
* [x] ✅ **Sin cambios en el resultado** (a mano, 04/12): GO:0072676 con las cachés reales da NPS 0,455, `activada`, sin llamadas al LLM, y crea los ficheros de fechas (13/11 en las búsquedas, 10/11 en MyGene y 26/10 en GO).
