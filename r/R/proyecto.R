# Crear, abrir y cerrar proyectos (N1), usuarios y autoría (N3).

db_connect <- function(path, read_only = FALSE) {
  flags <- if (read_only) RSQLite::SQLITE_RO else RSQLite::SQLITE_RWC
  con <- DBI::dbConnect(RSQLite::SQLite(), path, flags = flags)
  DBI::dbExecute(con, "PRAGMA foreign_keys = ON")
  DBI::dbExecute(con, "PRAGMA busy_timeout = 5000")
  if (!read_only) DBI::dbGetQuery(con, "PRAGMA journal_mode = WAL")
  con
}

get_meta <- function(con, key) {
  v <- DBI::dbGetQuery(con, "SELECT value FROM meta WHERE key = ?", params = list(key))$value
  if (length(v) == 0) NA_character_ else v
}

set_meta <- function(con, key, value) {
  DBI::dbExecute(con, "INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)",
                 params = list(key, as.character(value)))
}

get_revision <- function(con) as.integer(get_meta(con, "revision"))

ensure_user <- function(con, name, read_only = FALSE) {
  check_string(name, "user")
  u <- DBI::dbGetQuery(con, "SELECT guid, name FROM \"user\" WHERE name = ? ORDER BY created_at LIMIT 1",
                       params = list(name))
  if (nrow(u) == 1) return(list(guid = u$guid, name = u$name))
  guid <- new_guid()
  # El registro del codificador no es una escritura analítica: no sube la
  # revisión. En solo lectura el usuario existe solo en memoria.
  if (!read_only)
    DBI::dbExecute(con, "INSERT INTO \"user\" (guid, name, created_at) VALUES (?, ?, ?)",
                   params = list(guid, name, now_utc()))
  list(guid = guid, name = name)
}

set_project <- function(con, path, user, read_only) {
  if (!is.null(.qda$project) && DBI::dbIsValid(.qda$project$con)) DBI::dbDisconnect(.qda$project$con)
  .qda$project <- list(con = con, path = path, user = user, read_only = read_only)
  invisible(.qda$project)
}

project_info <- function(p = current_project()) {
  con <- p$con
  list(
    project_guid = get_meta(con, "project_guid"),
    name = get_meta(con, "name"),
    path = p$path,
    schema_version = schema_version(con),
    read_only = p$read_only,
    user = p$user,
    revision = get_revision(con)
  )
}

#' Crear un proyecto
#'
#' Crea un archivo de proyecto nuevo, aplica la migración inicial y lo deja
#' abierto en la sesión.
#'
#' @param path Ruta del archivo nuevo (por convención con extensión `.qda`).
#' @param name Nombre del proyecto.
#' @param user Nombre de quien codifica.
#' @return Lista con los datos del proyecto (invisible).
#' @examples
#' f <- tempfile(fileext = ".qda")
#' qda_create(f, "Estudio de adherencia", "Ana")
#' qda_close()
#' @export
qda_create <- function(path, name, user) {
  check_string(path, "path")
  check_string(name, "name")
  check_string(user, "user")
  if (file.exists(path)) qda_abort("E_CONFLICT", sprintf("Ya existe un archivo en '%s'", path), list(path = path))
  dir <- dirname(path)
  if (!dir.exists(dir)) qda_abort("E_NOT_FOUND", sprintf("No existe la carpeta '%s'", dir), list(path = dir))
  path <- file.path(normalizePath(dir, winslash = "/"), basename(path))
  con <- db_connect(path)
  ok <- FALSE
  on.exit(if (!ok) { DBI::dbDisconnect(con); unlink(c(path, paste0(path, c("-wal", "-shm")))) })
  migrate(con, path = NULL)
  t <- now_utc()
  DBI::dbWithTransaction(con, {
    set_meta(con, "project_guid", new_guid())
    set_meta(con, "name", name)
    set_meta(con, "app_version_created", pkg_version())
    set_meta(con, "app_version_modified", pkg_version())
    set_meta(con, "created_at", t)
  })
  u <- ensure_user(con, user)
  checkpoint(con)
  ok <- TRUE
  set_project(con, path, u, FALSE)
  invisible(project_info())
}

#' Abrir un proyecto
#'
#' Lee la versión del esquema antes que nada. Si el archivo es de una versión
#' anterior, lo respalda y lo migra; si es de una versión más nueva que la del
#' paquete, lo abre en solo lectura.
#'
#' Al abrir con permiso de escritura hace un respaldo automático en la
#' carpeta `<proyecto>-respaldos/` si el último tiene más de 24 horas, y
#' conserva los 5 más recientes (ver [qda_backup()]). Se ajusta con las
#' opciones `codifica.respaldos` (cuántos guardar; 0 desactiva) y
#' `codifica.respaldo_horas`.
#'
#' @param path Ruta del archivo de proyecto.
#' @param user Nombre de quien codifica. Se registra si es nuevo.
#' @return Lista con los datos del proyecto (invisible).
#' @export
qda_open <- function(path, user) {
  check_string(path, "path")
  check_string(user, "user")
  if (!file.exists(path)) qda_abort("E_NOT_FOUND", sprintf("No existe el archivo '%s'", path), list(path = path))
  path <- normalizePath(path, winslash = "/")
  probe <- tryCatch(suppressWarnings(DBI::dbConnect(RSQLite::SQLite(), path, flags = RSQLite::SQLITE_RO,
                                                    synchronous = NULL)), error = function(e) NULL)
  version <- if (is.null(probe)) NA_integer_ else tryCatch(schema_version(probe), error = function(e) NA_integer_)
  is_project <- !is.na(version) && tryCatch(DBI::dbExistsTable(probe, "meta"), error = function(e) FALSE)
  if (!is.null(probe)) DBI::dbDisconnect(probe)
  if (!is_project) qda_abort("E_VALIDATION", sprintf("'%s' no es un proyecto v\u00e1lido", path), list(path = path))
  latest <- latest_schema_version()
  read_only <- version > latest || file.access(path, 2) != 0
  con <- db_connect(path, read_only = read_only)
  if (!read_only && version < latest) {
    res <- tryCatch(migrate(con, path = path), error = function(e) {
      DBI::dbDisconnect(con)
      qda_abort("E_INTERNAL", paste("Fall\u00f3 la migraci\u00f3n; el archivo qued\u00f3 como estaba:", conditionMessage(e)))
    })
  }
  u <- ensure_user(con, user, read_only = read_only)
  if (!read_only) {
    checkpoint(con)
    auto_backup(con, path)
  }
  set_project(con, path, u, read_only)
  invisible(project_info())
}

#' Cerrar el proyecto abierto
#' @return `NULL` (invisible).
#' @export
qda_close <- function() {
  p <- .qda$project
  if (!is.null(p) && DBI::dbIsValid(p$con)) DBI::dbDisconnect(p$con)
  .qda$project <- NULL
  invisible(NULL)
}

#' Datos del proyecto abierto
#' @return Lista con `project_guid`, `name`, `path`, `schema_version`,
#'   `read_only`, `user` y `revision`.
#' @export
qda_project <- function() project_info()

# Escritura: una transacción, revisión + 1, autoría y change_log (N3).
write_tx <- function(fn, p = current_project()) {
  if (p$read_only)
    qda_abort("E_READ_ONLY", "El proyecto est\u00e1 abierto en solo lectura")
  con <- p$con
  tryCatch(DBI::dbExecute(con, "BEGIN IMMEDIATE"), error = function(e) {
    if (grepl("locked|busy", conditionMessage(e), ignore.case = TRUE))
      qda_abort("E_BUSY", "El proyecto est\u00e1 ocupado por otra escritura; intente de nuevo")
    stop(e)
  })
  ok <- FALSE
  on.exit(if (!ok) try(DBI::dbExecute(con, "ROLLBACK"), silent = TRUE))
  ctx <- list(con = con, rev = get_revision(con) + 1L, user = p$user$guid, now = now_utc(), log = 0L)
  ctx <- list2env(ctx)
  res <- fn(ctx)
  set_meta(con, "revision", ctx$rev)
  set_meta(con, "app_version_modified", pkg_version())
  DBI::dbExecute(con, "COMMIT")
  ok <- TRUE
  # Pasa lo escrito del registro WAL (-wal) al archivo .qda. Sin esto, quien
  # copia solo el .qda con el proyecto abierto (Explorador de Windows,
  # OneDrive, Dropbox) se lleva una copia sin los últimos cambios: en la
  # prueba con 50 entrevistas faltaban hasta 4 MB de trabajo.
  checkpoint(con)
  res
}

checkpoint <- function(con) {
  tryCatch(DBI::dbGetQuery(con, "PRAGMA wal_checkpoint(PASSIVE)"), error = function(e) NULL)
  invisible()
}

log_change <- function(ctx, entity, guid, operation, before = NULL, after = NULL) {
  # Desde el esquema 4 no se guarda la fila al crear un tramo o una
  # codificaci\u00f3n: la fila queda en su tabla (ver 004-livianos.sql).
  if (operation == "create" && entity %in% c("selection", "coding")) after <- NULL
  enc <- function(v) if (is.null(v)) NA_character_ else to_json(v)
  DBI::dbExecute(ctx$con,
    "INSERT INTO change_log (revision, at, user_guid, entity, entity_guid, operation, before, after)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    params = list(ctx$rev, ctx$now, ctx$user, entity, guid, operation, enc(before), enc(after)))
  ctx$log <- ctx$log + 1L
  invisible()
}

get_row <- function(con, table, guid) {
  row_to_list(DBI::dbGetQuery(con, sprintf("SELECT * FROM \"%s\" WHERE guid = ?", table), params = list(guid)))
}
