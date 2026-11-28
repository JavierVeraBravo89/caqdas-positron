-- Migración 002: multimedia (schema_version = 2)
-- Aprobada el 2026-11-28 (etapa B). No se edita después de publicada.
-- Agrega fuentes de imagen, audio y video, selecciones de región e intervalo,
-- y puntos de sincronización entre transcripción y medio.
-- Los archivos de medio viven en <proyecto>.qda-media/ y se referencian por ruta relativa y sha256.
-- La tabla selection se reconstruye porque SQLite no permite cambiar restricciones;
-- los GUID y las codificaciones se conservan.

-- REQUIERE foreign_keys = OFF: reconstruye una tabla (procedimiento de 12 pasos de SQLite).
-- El motor de migraciones debe, para este archivo: PRAGMA foreign_keys = OFF antes de BEGIN;
-- PRAGMA foreign_key_check antes de COMMIT (si devuelve filas, ROLLBACK); PRAGMA foreign_keys = ON después.
-- qda-migracion: foreign_keys=off

BEGIN;

ALTER TABLE source ADD COLUMN kind TEXT NOT NULL DEFAULT 'text'
  CHECK (kind IN ('text', 'image', 'audio', 'video'));

CREATE TABLE source_media (
  source_guid TEXT PRIMARY KEY REFERENCES source(guid),
  mime        TEXT NOT NULL,
  rel_path    TEXT NOT NULL,             -- relativa a <proyecto>.qda-media/, separador '/'
  sha256      TEXT NOT NULL CHECK (length(sha256) = 64),
  bytes       INTEGER NOT NULL CHECK (bytes >= 0),
  width       INTEGER CHECK (width IS NULL OR width > 0),
  height      INTEGER CHECK (height IS NULL OR height > 0),
  duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms > 0),
  CHECK (rel_path NOT LIKE '/%' AND rel_path NOT LIKE '%..%')
) WITHOUT ROWID;

CREATE TABLE selection_new (
  guid        TEXT PRIMARY KEY CHECK (length(guid) = 36),
  source_guid TEXT NOT NULL REFERENCES source(guid),
  kind        TEXT NOT NULL DEFAULT 'text' CHECK (kind IN ('text', 'region', 'time')),
  start_pos   INTEGER,
  end_pos     INTEGER,
  x           INTEGER,
  y           INTEGER,
  w           INTEGER,
  h           INTEGER,
  start_ms    INTEGER,
  end_ms      INTEGER,
  created_by  TEXT NOT NULL REFERENCES "user"(guid),
  created_at  TEXT NOT NULL,
  modified_by TEXT NOT NULL REFERENCES "user"(guid),
  modified_at TEXT NOT NULL,
  deleted_at  TEXT,
  CHECK (kind <> 'text' OR (start_pos IS NOT NULL AND end_pos IS NOT NULL AND start_pos >= 0 AND start_pos < end_pos
                            AND x IS NULL AND start_ms IS NULL)),
  CHECK (kind <> 'region' OR (x >= 0 AND y >= 0 AND w > 0 AND h > 0 AND start_pos IS NULL AND start_ms IS NULL)),
  CHECK (kind <> 'time' OR (start_ms >= 0 AND start_ms < end_ms AND start_pos IS NULL AND x IS NULL))
) WITHOUT ROWID;

INSERT INTO selection_new (guid, source_guid, kind, start_pos, end_pos, created_by, created_at, modified_by, modified_at, deleted_at)
  SELECT guid, source_guid, 'text', start_pos, end_pos, created_by, created_at, modified_by, modified_at, deleted_at FROM selection;
DROP TABLE selection;
ALTER TABLE selection_new RENAME TO selection;
CREATE INDEX selection_by_source ON selection (source_guid, start_pos);

-- Rango de texto: igual que en 001, solo para selecciones de texto.
CREATE TRIGGER selection_range_insert
BEFORE INSERT ON selection
WHEN NEW.kind = 'text' AND NEW.end_pos > (SELECT n_codepoints FROM source WHERE guid = NEW.source_guid)
BEGIN
  SELECT RAISE(ABORT, 'selection fuera del texto de la fuente');
END;
CREATE TRIGGER selection_range_update
BEFORE UPDATE OF start_pos, end_pos, source_guid, kind ON selection
WHEN NEW.kind = 'text' AND NEW.end_pos > (SELECT n_codepoints FROM source WHERE guid = NEW.source_guid)
BEGIN
  SELECT RAISE(ABORT, 'selection fuera del texto de la fuente');
END;
-- El tipo de selección debe calzar con el de la fuente.
CREATE TRIGGER selection_kind_insert
BEFORE INSERT ON selection
WHEN (NEW.kind = 'region' AND (SELECT kind FROM source WHERE guid = NEW.source_guid) <> 'image')
  OR (NEW.kind = 'time' AND (SELECT kind FROM source WHERE guid = NEW.source_guid) NOT IN ('audio', 'video'))
BEGIN
  SELECT RAISE(ABORT, 'tipo de selección incompatible con la fuente');
END;
CREATE TRIGGER selection_region_bounds
BEFORE INSERT ON selection
WHEN NEW.kind = 'region' AND EXISTS (SELECT 1 FROM source_media m WHERE m.source_guid = NEW.source_guid
       AND m.width IS NOT NULL AND (NEW.x + NEW.w > m.width OR NEW.y + NEW.h > m.height))
BEGIN
  SELECT RAISE(ABORT, 'región fuera de la imagen');
END;

CREATE TABLE sync_point (
  source_guid TEXT NOT NULL REFERENCES source(guid),
  position    INTEGER NOT NULL CHECK (position >= 0),   -- punto de código en plain_text
  ms          INTEGER NOT NULL CHECK (ms >= 0),
  PRIMARY KEY (source_guid, position)
) WITHOUT ROWID;

UPDATE meta SET value = '2' WHERE key = 'schema_version';
PRAGMA user_version = 2;

COMMIT;
