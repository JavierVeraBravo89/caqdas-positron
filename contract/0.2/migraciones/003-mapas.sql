-- Migración 003: mapas conceptuales, relaciones entre códigos y consultas guardadas (schema_version = 3)
-- Aprobada el 2026-11-28 (etapa B). No se edita después de publicada.
-- Nombres alineados con REFI-QDA (Graph, Vertex, Edge) para exportar .qdpx directamente.

-- REQUIERE foreign_keys = OFF: reconstruye una tabla (procedimiento de 12 pasos de SQLite).
-- El motor de migraciones debe, para este archivo: PRAGMA foreign_keys = OFF antes de BEGIN;
-- PRAGMA foreign_key_check antes de COMMIT (si devuelve filas, ROLLBACK); PRAGMA foreign_keys = ON después.
-- qda-migracion: foreign_keys=off

BEGIN;

CREATE TABLE code_relation (
  guid        TEXT PRIMARY KEY CHECK (length(guid) = 36),
  from_code   TEXT NOT NULL REFERENCES code(guid),
  to_code     TEXT NOT NULL REFERENCES code(guid),
  type        TEXT NOT NULL CHECK (length(trim(type)) > 0),
  directed    INTEGER NOT NULL DEFAULT 1 CHECK (directed IN (0, 1)),
  description TEXT,
  created_by  TEXT NOT NULL REFERENCES "user"(guid),
  created_at  TEXT NOT NULL,
  modified_by TEXT NOT NULL REFERENCES "user"(guid),
  modified_at TEXT NOT NULL,
  deleted_at  TEXT,
  CHECK (from_code <> to_code)
) WITHOUT ROWID;
CREATE UNIQUE INDEX code_relation_unique
  ON code_relation (from_code, to_code, type) WHERE deleted_at IS NULL;

CREATE TABLE graph (
  guid        TEXT PRIMARY KEY CHECK (length(guid) = 36),
  name        TEXT NOT NULL,
  description TEXT,
  created_by  TEXT NOT NULL REFERENCES "user"(guid),
  created_at  TEXT NOT NULL,
  modified_by TEXT NOT NULL REFERENCES "user"(guid),
  modified_at TEXT NOT NULL,
  deleted_at  TEXT
) WITHOUT ROWID;

-- Referencia polimórfica como en note_link: la existencia del destino la verifica el paquete.
CREATE TABLE graph_vertex (
  guid        TEXT PRIMARY KEY CHECK (length(guid) = 36),
  graph_guid  TEXT NOT NULL REFERENCES graph(guid),
  target_type TEXT NOT NULL CHECK (target_type IN ('code', 'source', 'note', 'case', 'selection', 'free')),
  target_guid TEXT,
  label       TEXT NOT NULL DEFAULT '',
  x           REAL NOT NULL DEFAULT 0,
  y           REAL NOT NULL DEFAULT 0,
  color       TEXT CHECK (color IS NULL OR color GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]'),
  shape       TEXT NOT NULL DEFAULT 'rectangle' CHECK (shape IN ('rectangle', 'ellipse', 'note')),
  CHECK ((target_type = 'free') = (target_guid IS NULL))
) WITHOUT ROWID;
CREATE INDEX graph_vertex_by_graph ON graph_vertex (graph_guid);

CREATE TABLE graph_edge (
  guid          TEXT PRIMARY KEY CHECK (length(guid) = 36),
  graph_guid    TEXT NOT NULL REFERENCES graph(guid),
  from_vertex   TEXT NOT NULL REFERENCES graph_vertex(guid),
  to_vertex     TEXT NOT NULL REFERENCES graph_vertex(guid),
  label         TEXT,
  directed      INTEGER NOT NULL DEFAULT 1 CHECK (directed IN (0, 1)),
  relation_guid TEXT REFERENCES code_relation(guid)
) WITHOUT ROWID;
CREATE INDEX graph_edge_by_graph ON graph_edge (graph_guid);
CREATE TRIGGER graph_edge_same_graph
BEFORE INSERT ON graph_edge
WHEN (SELECT graph_guid FROM graph_vertex WHERE guid = NEW.from_vertex) <> NEW.graph_guid
  OR (SELECT graph_guid FROM graph_vertex WHERE guid = NEW.to_vertex) <> NEW.graph_guid
BEGIN
  SELECT RAISE(ABORT, 'arista con vértices de otro mapa');
END;

CREATE TABLE saved_query (
  guid        TEXT PRIMARY KEY CHECK (length(guid) = 36),
  name        TEXT NOT NULL,
  expr        TEXT NOT NULL,             -- JSON con el esquema QueryExpr del contrato
  filter      TEXT,                      -- JSON con el esquema AnalysisFilter
  created_by  TEXT NOT NULL REFERENCES "user"(guid),
  created_at  TEXT NOT NULL,
  modified_by TEXT NOT NULL REFERENCES "user"(guid),
  modified_at TEXT NOT NULL,
  deleted_at  TEXT,
  CHECK (json_valid(expr) AND (filter IS NULL OR json_valid(filter)))
) WITHOUT ROWID;

-- note_link admite mapas como destino de un memo (reconstrucción por la restricción CHECK).
CREATE TABLE note_link_new (
  note_guid   TEXT NOT NULL REFERENCES note(guid),
  target_type TEXT NOT NULL CHECK (target_type IN ('project', 'source', 'selection', 'code', 'coding', 'case', 'graph')),
  target_guid TEXT NOT NULL,
  PRIMARY KEY (note_guid, target_type, target_guid)
) WITHOUT ROWID;
INSERT INTO note_link_new SELECT note_guid, target_type, target_guid FROM note_link;
DROP TABLE note_link;
ALTER TABLE note_link_new RENAME TO note_link;
CREATE INDEX note_link_by_target ON note_link (target_guid);

UPDATE meta SET value = '3' WHERE key = 'schema_version';
PRAGMA user_version = 3;

COMMIT;
