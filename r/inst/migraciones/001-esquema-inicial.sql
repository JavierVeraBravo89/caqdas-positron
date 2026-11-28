-- Migración 001: esquema inicial (schema_version = 1)
-- Aprobado el 2026-11-28. No se edita después de publicado: todo cambio es una migración nueva.
-- Convenciones:
--   guid        UUID v4 en minúsculas, sin llaves; nunca se regenera.
--   *_at        ISO 8601 en UTC (ej. 2026-11-28T15:40:00Z).
--   deleted_at  borrado lógico; NULL = vigente.
--   start_pos / end_pos  puntos de código Unicode sobre source.plain_text, inicio 0, final exclusivo.
-- Cada conexión debe ejecutar: PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;

BEGIN;

CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
) WITHOUT ROWID;
-- Claves obligatorias: project_guid, name, schema_version, app_version_created,
-- app_version_modified, created_at, revision.

CREATE TABLE "user" (
  guid        TEXT PRIMARY KEY CHECK (length(guid) = 36),
  name        TEXT NOT NULL,
  external_id TEXT,
  created_at  TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE source (
  guid            TEXT PRIMARY KEY CHECK (length(guid) = 36),
  name            TEXT NOT NULL,
  description     TEXT,
  plain_text      TEXT NOT NULL,           -- canónico: UTF-8, saltos LF, sin BOM; inmutable
  sha256          TEXT NOT NULL CHECK (length(sha256) = 64),
  n_codepoints    INTEGER NOT NULL CHECK (n_codepoints >= 0),
  original_format TEXT NOT NULL DEFAULT 'txt',
  original_blob   BLOB,
  created_by      TEXT NOT NULL REFERENCES "user"(guid),
  created_at      TEXT NOT NULL,
  modified_by     TEXT NOT NULL REFERENCES "user"(guid),
  modified_at     TEXT NOT NULL,
  deleted_at      TEXT,
  CHECK (n_codepoints = length(plain_text))
) WITHOUT ROWID;

CREATE TRIGGER source_text_immutable
BEFORE UPDATE OF plain_text, sha256, n_codepoints ON source
BEGIN
  SELECT RAISE(ABORT, 'source.plain_text es inmutable');
END;

CREATE TABLE code (
  guid        TEXT PRIMARY KEY CHECK (length(guid) = 36),
  name        TEXT NOT NULL,
  description TEXT,
  color       TEXT CHECK (color IS NULL OR color GLOB '#[0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F][0-9a-fA-F]'),
  is_codable  INTEGER NOT NULL DEFAULT 1 CHECK (is_codable IN (0, 1)),
  parent_guid TEXT REFERENCES code(guid),
  position    INTEGER NOT NULL DEFAULT 0,
  status      TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'candidate')),
  created_by  TEXT NOT NULL REFERENCES "user"(guid),
  created_at  TEXT NOT NULL,
  modified_by TEXT NOT NULL REFERENCES "user"(guid),
  modified_at TEXT NOT NULL,
  deleted_at  TEXT,
  CHECK (parent_guid IS NULL OR parent_guid <> guid)
) WITHOUT ROWID;
-- Nombre único entre hermanos vigentes (los ciclos de jerarquía los impide el paquete).
CREATE UNIQUE INDEX code_sibling_name
  ON code (ifnull(parent_guid, ''), name) WHERE deleted_at IS NULL;

CREATE TABLE selection (
  guid        TEXT PRIMARY KEY CHECK (length(guid) = 36),
  source_guid TEXT NOT NULL REFERENCES source(guid),
  start_pos   INTEGER NOT NULL CHECK (start_pos >= 0),
  end_pos     INTEGER NOT NULL,
  created_by  TEXT NOT NULL REFERENCES "user"(guid),
  created_at  TEXT NOT NULL,
  modified_by TEXT NOT NULL REFERENCES "user"(guid),
  modified_at TEXT NOT NULL,
  deleted_at  TEXT,
  CHECK (start_pos < end_pos)
) WITHOUT ROWID;
CREATE INDEX selection_by_source ON selection (source_guid, start_pos);

CREATE TRIGGER selection_range_insert
BEFORE INSERT ON selection
WHEN NEW.end_pos > (SELECT n_codepoints FROM source WHERE guid = NEW.source_guid)
BEGIN
  SELECT RAISE(ABORT, 'selection fuera del texto de la fuente');
END;
CREATE TRIGGER selection_range_update
BEFORE UPDATE OF start_pos, end_pos, source_guid ON selection
WHEN NEW.end_pos > (SELECT n_codepoints FROM source WHERE guid = NEW.source_guid)
BEGIN
  SELECT RAISE(ABORT, 'selection fuera del texto de la fuente');
END;

CREATE TABLE ai_suggestion (
  guid           TEXT PRIMARY KEY CHECK (length(guid) = 36),
  task           TEXT NOT NULL CHECK (task IN ('deductive', 'open', 'categorize', 'summarize', 'consistency')),
  source_guid    TEXT REFERENCES source(guid),
  start_pos      INTEGER,
  end_pos        INTEGER,
  quote          TEXT,
  code_guid      TEXT REFERENCES code(guid),
  proposed_code  TEXT,
  rationale      TEXT,
  provider       TEXT NOT NULL,
  model          TEXT NOT NULL,
  prompt_id      TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  params         TEXT,                     -- JSON
  created_at     TEXT NOT NULL,
  decision       TEXT NOT NULL DEFAULT 'pending' CHECK (decision IN ('pending', 'accepted', 'modified', 'rejected')),
  decided_by     TEXT REFERENCES "user"(guid),
  decided_at     TEXT,
  CHECK ((decision = 'pending') = (decided_at IS NULL))
) WITHOUT ROWID;

CREATE TABLE coding (
  guid            TEXT PRIMARY KEY CHECK (length(guid) = 36),
  selection_guid  TEXT NOT NULL REFERENCES selection(guid),
  code_guid       TEXT NOT NULL REFERENCES code(guid),
  origin          TEXT NOT NULL DEFAULT 'human' CHECK (origin IN ('human', 'ai')),
  suggestion_guid TEXT REFERENCES ai_suggestion(guid),
  created_by      TEXT NOT NULL REFERENCES "user"(guid),
  created_at      TEXT NOT NULL,
  deleted_at      TEXT,
  CHECK (origin = 'human' OR suggestion_guid IS NOT NULL)
) WITHOUT ROWID;
CREATE INDEX coding_by_code ON coding (code_guid);
CREATE INDEX coding_by_selection ON coding (selection_guid);
-- Un mismo codificador no aplica dos veces el mismo código al mismo tramo.
CREATE UNIQUE INDEX coding_unique
  ON coding (selection_guid, code_guid, created_by) WHERE deleted_at IS NULL;

CREATE TABLE note (
  guid        TEXT PRIMARY KEY CHECK (length(guid) = 36),
  title       TEXT,
  text        TEXT NOT NULL DEFAULT '',
  created_by  TEXT NOT NULL REFERENCES "user"(guid),
  created_at  TEXT NOT NULL,
  modified_by TEXT NOT NULL REFERENCES "user"(guid),
  modified_at TEXT NOT NULL,
  deleted_at  TEXT
) WITHOUT ROWID;

-- Referencias polimórficas: target_type declara la tabla; la existencia del destino la verifica el paquete.
CREATE TABLE note_link (
  note_guid   TEXT NOT NULL REFERENCES note(guid),
  target_type TEXT NOT NULL CHECK (target_type IN ('project', 'source', 'selection', 'code', 'coding', 'case')),
  target_guid TEXT NOT NULL,
  PRIMARY KEY (note_guid, target_type, target_guid)
) WITHOUT ROWID;
CREATE INDEX note_link_by_target ON note_link (target_guid);

CREATE TABLE "case" (
  guid        TEXT PRIMARY KEY CHECK (length(guid) = 36),
  name        TEXT NOT NULL,
  description TEXT,
  created_by  TEXT NOT NULL REFERENCES "user"(guid),
  created_at  TEXT NOT NULL,
  modified_by TEXT NOT NULL REFERENCES "user"(guid),
  modified_at TEXT NOT NULL,
  deleted_at  TEXT
) WITHOUT ROWID;

CREATE TABLE case_member (
  case_guid   TEXT NOT NULL REFERENCES "case"(guid),
  target_type TEXT NOT NULL CHECK (target_type IN ('source', 'selection')),
  target_guid TEXT NOT NULL,
  PRIMARY KEY (case_guid, target_type, target_guid)
) WITHOUT ROWID;

CREATE TABLE variable (
  guid        TEXT PRIMARY KEY CHECK (length(guid) = 36),
  name        TEXT NOT NULL UNIQUE,
  type        TEXT NOT NULL CHECK (type IN ('Text', 'Boolean', 'Integer', 'Float', 'Date', 'DateTime')),
  description TEXT,
  created_by  TEXT NOT NULL REFERENCES "user"(guid),
  created_at  TEXT NOT NULL,
  modified_by TEXT NOT NULL REFERENCES "user"(guid),
  modified_at TEXT NOT NULL,
  deleted_at  TEXT
) WITHOUT ROWID;

CREATE TABLE variable_value (
  variable_guid TEXT NOT NULL REFERENCES variable(guid),
  target_type   TEXT NOT NULL CHECK (target_type IN ('case', 'source')),
  target_guid   TEXT NOT NULL,
  value         TEXT,                      -- texto; el paquete lo convierte según variable.type
  PRIMARY KEY (variable_guid, target_type, target_guid)
) WITHOUT ROWID;

CREATE TABLE change_log (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  revision    INTEGER NOT NULL,
  at          TEXT NOT NULL,
  user_guid   TEXT REFERENCES "user"(guid),
  entity      TEXT NOT NULL,
  entity_guid TEXT NOT NULL,
  operation   TEXT NOT NULL CHECK (operation IN ('create', 'update', 'delete', 'restore', 'merge', 'import')),
  before      TEXT,                        -- JSON
  after       TEXT                         -- JSON
);
CREATE INDEX change_log_by_revision ON change_log (revision);
CREATE TRIGGER change_log_no_update BEFORE UPDATE ON change_log
BEGIN SELECT RAISE(ABORT, 'change_log solo admite inserciones'); END;
CREATE TRIGGER change_log_no_delete BEFORE DELETE ON change_log
BEGIN SELECT RAISE(ABORT, 'change_log solo admite inserciones'); END;

INSERT INTO meta (key, value) VALUES ('schema_version', '1'), ('revision', '0');
PRAGMA user_version = 1;

COMMIT;
