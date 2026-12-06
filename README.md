# G-04 · Migración de procedimientos a la Base de Conocimiento y dataset de evaluación

**Historia:** Como equipo del proyecto, queremos los procedimientos existentes migrados a la base de conocimiento y un conjunto etiquetado de al menos 100 preguntas en español, para que la IA tenga contenido real y pueda medirse.
**Requisitos SRS:** BR-04, NFR-20 · **Responsables:** Mariana, Eduardo · **Semana:** W1–W4

## Contenido del paquete

```
g04/
├── fuentes/            PDF original (MAP SIS 01) — súbanlo también a MinIO como evidencia
├── kb/procedimientos/  9 artículos Markdown en español con metadatos YAML (KB-SIS-001 … 009)
├── eval/
│   ├── generar_dataset.py       fuente editable del dataset
│   ├── dataset_evaluacion.json  112 preguntas etiquetadas (para MLflow / H-05)
│   └── dataset_evaluacion.csv   mismo contenido para revisar en Excel
├── sql/001_kb_schema.sql        tablas kb_article, kb_chunk (pgvector) y eval_question
└── scripts/
    ├── cargar_kb.py             carga idempotente (artículos + chunks + embeddings + dataset)
    ├── validar_dataset.py       verifica los criterios de aceptación (sirve para CI)
    └── requirements.txt
```

---

## Paso 1 · Formatear y migrar los documentos (sub-tarea 1)

**Ya hecho para MAP SIS 01.** El procedimiento se dividió en 9 artículos temáticos para que la búsqueda recupere fragmentos precisos y cada artículo tenga su propio control de acceso:

| ID | Artículo | Roles |
| --- | --- | --- |
| KB-SIS-001 | Objetivo, alcance y participantes | todos |
| KB-SIS-002 | Cómo reportar una falla (guía para el usuario) | todos |
| KB-SIS-003 | Correctivo interno (flujo de Sistemas) | agente, supervisor |
| KB-SIS-004 | Correctivo externo con proveedor | agente, supervisor |
| KB-SIS-005 | Externo vía DMAyF (K1000 / 072) | agente, supervisor |
| KB-SIS-006 | Mantenimiento preventivo programado | todos |
| KB-SIS-007 | Catálogo de formatos y sistemas | todos |
| KB-SIS-008 | Indicadores y tiempos de respuesta | todos |
| KB-SIS-009 | Control de proveedores externos | agente, supervisor |

**Para cada procedimiento nuevo que les entreguen**, repitan el patrón:

1. Copien un artículo existente como plantilla y asignen el siguiente ID (`KB-SIS-010`, o `KB-INS-001` para instalaciones).
2. Llenen los metadatos: `titulo`, `tipo`, `categoria`, `roles_permitidos`, `procedimiento_origen`, `revision_origen`, `fecha_revision_origen`, `archivo_fuente`, `etiquetas`.
3. Redacten en español claro, con secciones `## ` cortas (cada sección se convierte en un fragmento de búsqueda).
4. No inventen datos que el documento no dice: si algo es ambiguo, déjenlo explícito (vean la nota de vigencia en KB-SIS-001 y las aclaraciones en KB-SIS-008). Esto cubre NFR-21.
5. Pongan entre comillas en el YAML los valores que parezcan números (por ejemplo `"072"`), o YAML los convierte.

**Pendiente de confirmar con el cliente:** el MAP SIS 01 es revisión 05 de enero de 2017. Pregunten si hay una versión más reciente y qué significan las siglas **RED** y **DMAyF**; el documento no las desarrolla, así que la KB no las expande.

## Paso 2 · Dataset de 100+ preguntas (sub-tarea 2)

`eval/dataset_evaluacion.json` / `.csv` contiene **112 preguntas** en español con esta estructura:

| Campo | Uso en la evaluación (NFR-20) |
| --- | --- |
| `pregunta`, `respuesta_esperada` | exactitud de la respuesta |
| `articulos_relevantes` | relevancia de la recuperación (recall@k, MRR) y grounding (¿citó la fuente correcta?) |
| `palabras_clave` | calificación automática rápida: % de palabras clave presentes en la respuesta |
| `debe_responder` | tasa de respuestas no sustentadas: si es `false`, la IA debe decir "no tengo respuesta confiable" |
| `tipo` | desglose de métricas por tipo de pregunta |
| `rol` | cumplimiento de autorización: ejecuten cada pregunta con ese rol |

**Distribución:** 64 factuales, 11 de procedimiento, 12 de razonamiento, 11 en lenguaje coloquial (paráfrasis), 11 sin respuesta en la KB y 3 que piden datos sensibles. Roles: 43 empleado, 43 agente, 26 supervisor. Los 9 artículos tienen preguntas.

**Para agregar preguntas:** editen la lista en `generar_dataset.py`, ejecuten `python eval/generar_dataset.py` y luego `python scripts/validar_dataset.py`. El validador falla si hay menos de 100 preguntas, IDs o preguntas duplicadas, artículos inexistentes, o una pregunta asignada a un rol que no puede ver sus artículos.

**Recomendado antes de cerrar la tarjeta:** que alguien de Informática y Sistemas del DIF revise 20 o 30 respuestas esperadas y lo registren como evidencia de validación.

## Paso 3 · Ejecutar la carga en staging / producción (sub-tarea 3)

```bash
# 1. Dependencias
pip install -r scripts/requirements.txt

# 2. Modelo de embeddings local (multilingüe, 1024 dimensiones)
docker compose exec ollama ollama pull bge-m3

# 3. Esquema (omitan este paso si sus migraciones ya crean estas tablas;
#    en ese caso ajusten los nombres de columnas en cargar_kb.py)
psql "$DATABASE_URL" -f sql/001_kb_schema.sql

# 4. Validar sin tocar la base de datos
python scripts/validar_dataset.py
python scripts/cargar_kb.py --dry-run

# 5. Cargar
export DATABASE_URL=postgresql://usuario:clave@host:5432/bd
export OLLAMA_URL=http://localhost:11434
python scripts/cargar_kb.py
```

- La carga corre en **una sola transacción**: si algo falla, no queda nada a medias.
- Es **idempotente**: volver a ejecutarla solo re-procesa los artículos cuyo contenido cambió y les sube la `version`. Usen `--forzar` si cambian de modelo de embeddings.
- Si Ollama aún no está listo, `--sin-embeddings` carga el texto (la búsqueda por palabra clave ya funciona) y después pueden ejecutar `--forzar` para generar los vectores.
- Corran primero en **staging**, verifiquen, y luego en **producción** con su propio `DATABASE_URL`.

## Paso 4 · Verificar los criterios de aceptación

```sql
-- Procedimientos cargados y estructurados
SELECT id, titulo, roles_permitidos, version FROM kb_article ORDER BY id;          -- 9 filas
SELECT count(*) AS chunks, count(embedding) AS con_vector FROM kb_chunk;          -- 39 / 39

-- Búsqueda por palabra clave respetando el rol (prueba rápida)
SELECT c.article_id, c.seccion
FROM kb_chunk c JOIN kb_article a ON a.id = c.article_id,
     plainto_tsquery('spanish', 'tiempo respuesta oficinas externas') q
WHERE c.tsv @@ q AND 'empleado' = ANY(a.roles_permitidos)
ORDER BY ts_rank(c.tsv, q) DESC LIMIT 3;   -- esperado: KB-SIS-002 y KB-SIS-008

-- Dataset listo
SELECT tipo, count(*) FROM eval_question GROUP BY tipo;                           -- total 112
```

Guarden capturas de estas consultas y de la salida del script como evidencia en Notion y Drive.

## Checklist de la tarjeta G-04

- [x] Formatear y migrar documentos existentes a la KB → `kb/procedimientos/` (9 artículos)
- [x] Preparar CSV/JSON con 100 preguntas de evaluación → `eval/` (112 preguntas)
- [ ] Ejecutar el script de carga en staging/producción → Paso 3 (probado localmente en PostgreSQL 16 + pgvector)
- [ ] Criterio: procedimientos cargados y estructurados en BD → Paso 4
- [x] Criterio: dataset etiquetado de 100+ preguntas en español listo para pruebas
