-- 004: proyectos más livianos (aprobado por Javier el 2026-11-30).
--
-- 1. El archivo original de cada fuente se guarda comprimido con gzip. La
--    columna nueva dice cómo está guardado; NULL es sin comprimir. El motor
--    comprime los originales existentes en R después de estas sentencias
--    (migration_hooks en R/migraciones.R), dentro de la misma transacción.
-- 2. El registro de cambios ya no guarda la fila completa al crear un tramo
--    o una codificación: esas filas nunca se borran de verdad (el borrado es
--    lógico) y su estado inicial queda en la propia fila o en el "before" de
--    su primera modificación. Era el 80 % del registro.
-- Después de migrar, el motor compacta el archivo (VACUUM).

ALTER TABLE source ADD COLUMN original_compression TEXT
  CHECK (original_compression IS NULL OR original_compression = 'gzip');

-- El registro solo admite inserciones; el disparador se suspende para esta
-- única limpieza y se vuelve a crear igual.
DROP TRIGGER change_log_no_update;
UPDATE change_log SET after = NULL
WHERE operation = 'create' AND entity IN ('selection', 'coding');
CREATE TRIGGER change_log_no_update BEFORE UPDATE ON change_log
BEGIN SELECT RAISE(ABORT, 'change_log solo admite inserciones'); END;
