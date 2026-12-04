# Caducidad de las cachés de artículos

## Para qué
Las cachés de la Fase 1 guardan qué artículos tiene cada gen y cada ruta. Las fuentes cambian: salen artículos nuevos y GO añade anotaciones. Sin caducidad, el programa repite para siempre la lista de artículos del día en que se descargó. Con ella, los datos de más de N días se descartan y se vuelven a buscar. **N = 60 por defecto (dos meses).** El usuario puede cambiarlo, bajo su responsabilidad, en ⚙ → Caducidad de datos (panel propio, separado de token-api).

## Objetivos
* Los datos que dicen **qué artículos hay** caducan a los N días y se vuelven a descargar en la siguiente ejecución que los necesite.
* N se cambia desde ⚙ → Caducidad de datos, la segunda opción de la rueda de ajustes (la primera es token-api), con un aviso: más días significa que pueden faltar artículos recientes.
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
* **Fecha de cada dato:** `fuentes/cache.py` guarda junto a cada caché que caduca un fichero `<caché>.fechas.json` con la fecha de descarga de cada clave. Al cargar, deja fuera las claves con más de N días. Al guardar, pone la fecha de hoy a las claves nuevas y a las caducadas que se han vuelto a descargar. En disco no se borra nada: lo caducado que no se pudo volver a descargar (por ejemplo, sin red) sigue con su fecha vieja, y subir los días en ⚙ lo recupera. Como todas las fuentes descargan lo que falta en la caché, lo caducado se vuelve a buscar sin cambiar cada fuente. Las claves sin fecha (las de una caché anterior a la caducidad) toman la fecha de modificación del fichero. Caduca lo que tiene **más** de N días.
* **GAF y OBO:** `red.descargar_archivo` los vuelve a descargar si su descarga, apuntada en `<fichero>.fecha` (o, si falta, la fecha de modificación), tiene más de N días ([ADR-002](../decisions/adr-002-europe-pmc-api.md)).
* **Dónde vive N:** `DIAS_CACHE` en `codigo/.env`, igual que el correo de NCBI (no es secreto, pero es configuración de quien usa el programa). Se lee en cada ejecución (`config.dias_cache()`). Si no está o no es un entero de 1 a 365, vale 60.
* **Puente e interfaz:** `GET /claves` devuelve los días (`cache`) y `POST /claves` con `{"proveedor": "cache", "accion": "guardar", "dias": n}` los cambia, como con NCBI. La rueda ⚙ tiene dos opciones, **token-api** y **Caducidad de datos**; la segunda abre su propio panel con los días, el aviso y un campo para cambiarlos.
* **Sin internet:** si la ruta necesita descargar algo (datos nuevos o caducados), la Fase 1 para con «Sin conexión a internet: esta ruta necesita artículos que no están en la caché o que tienen más de N días. Conéctate o sube los días en ⚙ → Caducidad de datos.» en vez de seguir con menos artículos. Europe PMC y la descarga de abstracts guardan antes lo ya descargado.
* **Fase 2:** lee `cache_mygene.json` (los alias del gen para el prompt) sin caducidad, así que no va a la red ni renueva los alias por su cuenta.
* **Programa de escritorio:** no lleva cachés de datos, solo el registro del LLM (`empaquetado/construir.py`). Los ficheros de GO (OBO, GAF) y la lista de inmunoglobulinas de HGNC los descarga el instalador (`--preparar-datos`), con la fecha de ese día; los artículos, la primera ejecución de cada ruta.
* **Fase 2 en el puente:** guarda en memoria la ontología del OBO, pero la vuelve a cargar si cambia la fecha del fichero, así que usa el OBO renovado por la Fase 1 sin reiniciar el programa.

## Alternativas
* **A. Caducidad automática fija:** simple, pero el usuario no la controla. Por ejemplo, no podría alargarla para una demo.
* **B. Solo a demanda (fecha y botón):** nada caduca solo y depende de que alguien se acuerde de actualizar.
* **C. Automática a los 60 días y configurable en ⚙** (elegida por el equipo el 2026-12-04): actualizada por defecto, con control del usuario bajo su responsabilidad.

## Consecuencias que hay que tener en cuenta
* **El programa y la presentación.** Recién instalado, la primera ejecución de cada ruta descarga sus artículos (unos 10 min con GO:0072676, con internet) y pide clave del LLM para las preguntas que no estén en el registro. Para la demo conviene ejecutar antes las rutas que se vayan a enseñar: después salen en segundos durante N días. El programa que ya tiene Miguel no cambia: no tiene esta versión.
* **Los KPI «con cachés» (unos 8 s) solo valen dentro de los N días.** Pasado ese tiempo, la ejecución cuesta como en frío.
* **Reproducibilidad:** dos ejecuciones separadas más de N días pueden elegir PMIDs distintos (ADR-002). Es justo lo que se busca.
* **Alguna pregunta al LLM puede repetirse.** El registro no caduca, pero el prompt lleva los alias del gen (MyGene) y el nombre del proceso (OBO). Si al renovarlos cambian, cambia la huella y las preguntas de ese gen o proceso se vuelven a hacer una vez. Es raro, porque los alias y los nombres de GO cambian poco.

## Criterios de aceptación
* [x] ✅ **Caduca lo de más de N días** (`tests/test_cache.py`): con 60 días, una clave de hace 61 se descarta y una de hace 60 se queda; al guardar, las nuevas y las caducadas que se han vuelto a descargar llevan la fecha de hoy, y lo caducado que no se ha vuelto a descargar se conserva en disco con su fecha.
* [x] ✅ **Claves sin fecha y ficheros de fechas rotos** (`tests/test_cache.py`): toman la fecha de modificación de la caché, sin fallar.
* [x] ✅ **N mal escrito** (`tests/test_cache.py`): «treinta», 0, −5, vacío, 400 o 12.5 dan 60.
* [x] ✅ **GAF y OBO** (`tests/test_red.py`): con una descarga de hace 64 días se vuelven a descargar y se apunta la fecha de hoy; con una de hace 14, no.
* [x] ✅ **Sin internet** (`tests/test_cache.py`): Europe PMC no se traga la falta de conexión y la Fase 1 para con el mensaje, que nombra los días y ⚙ → Caducidad de datos. Lo caducado sigue en disco y, con más días, se usa sin red.
* [x] ✅ **Fase 2 sin red** (`tests/test_cache.py`): lee los alias de MyGene sin caducidad.
* [x] ✅ **⚙ → Caducidad de datos** (`tests/test_puente_claves.py`; a mano con el puente y en Chrome, 04/12): la rueda muestra las dos opciones y la caducidad no aparece en token-api; 60 por defecto; guardar 90 escribe `DIAS_CACHE=90` sin tocar el resto del `.env` y la Fase 1 lo lee sin reiniciar; 0, 366, un texto o un decimal se rechazan; si `DIAS_CACHE` está en el entorno del sistema, no se puede cambiar; desde otra web, 403.
* [x] ✅ **Programa de escritorio** (`tests/test_construir.py`): de `codigo/data` solo lleva `respuestas_llm.jsonl`; ni cachés, ni ficheros de GO, ni fechas.
* [x] ✅ **El OBO renovado llega a la Fase 2** (`tests/test_prompt.py`): si cambia el fichero, `proceso.nombre` y `signo_camino` usan el nuevo sin reiniciar.
* [x] ✅ **Sin cambios en el resultado** (a mano, 04/12): GO:0072676 con las cachés reales da NPS 0,455, `activada`, sin llamadas al LLM, y crea los ficheros de fechas (13/11 en las búsquedas, 10/11 en MyGene y 26/10 en GO).
