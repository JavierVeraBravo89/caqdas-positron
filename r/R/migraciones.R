# Motor de migraciones (ítem N2).
#
# Cada archivo inst/migraciones/NNN-*.sql lleva el esquema de la versión NNN-1
# a la NNN. Los archivos publicados no se editan. El motor:
#   1. lee PRAGMA user_version antes que nada;
#   2. si hay migraciones pendientes, respalda el archivo con VACUUM INTO;
#   3. aplica cada migración dentro de una transacción propia (las sentencias
#      BEGIN y COMMIT del archivo se descartan);
#   4. es idempotente: sin migraciones pendientes no hace nada.

migrations_dir <- function() system.file("migraciones", package = "caqdas", mustWork = TRUE)

list_migrations <- function(dir = migrations_dir()) {
  files <- list.files(dir, pattern = "^[0-9]{3}-.*\\.sql$", full.names = TRUE)
  files <- sort(files)
  versions <- as.integer(substr(basename(files), 1, 3))
  if (anyDuplicated(versions) || !identical(versions, seq_along(versions)))
    stop("Las migraciones deben numerarse 001, 002, ... sin huecos")
  data.frame(version = versions, file = files, stringsAsFactors = FALSE)
}

latest_schema_version <- function(dir = migrations_dir()) {
  m <- list_migrations(dir)
  if (nrow(m) == 0) 0L else max(m$version)
}

schema_version <- function(con) {
  as.integer(DBI::dbGetQuery(con, "PRAGMA user_version")[[1]])
}

# Divide un script SQL en sentencias. Respeta comillas, comentarios y los
# cuerpos BEGIN ... END de los disparadores.
split_sql <- function(sql) {
  chars <- strsplit(sql, "")[[1]]
  n <- length(chars)
  out <- character()
  buf <- character()
  i <- 1L
  in_quote <- NA_character_
  while (i <= n) {
    ch <- chars[i]
    nx <- if (i < n) chars[i + 1L] else ""
    if (!is.na(in_quote)) {
      buf <- c(buf, ch)
      if (ch == in_quote) {
        if (nx == in_quote) { buf <- c(buf, nx); i <- i + 1L } else in_quote <- NA_character_
      }
    } else if (ch == "-" && nx == "-") {
      while (i <= n && chars[i] != "\n") i <- i + 1L
      buf <- c(buf, "\n")
    } else if (ch == "/" && nx == "*") {
      i <- i + 2L
      while (i < n && !(chars[i] == "*" && chars[i + 1L] == "/")) i <- i + 1L
      i <- i + 1L
    } else if (ch %in% c("'", "\"", "`")) {
      in_quote <- ch
      buf <- c(buf, ch)
    } else if (ch == ";") {
      stmt <- trimws(paste(buf, collapse = ""))
      is_trigger <- grepl("^CREATE\\s+(TEMP\\s+|TEMPORARY\\s+)?TRIGGER", stmt, ignore.case = TRUE)
      if (is_trigger && !grepl("\\bEND$", stmt, ignore.case = TRUE)) {
        buf <- c(buf, ch)  # punto y coma dentro del cuerpo del disparador
      } else {
        if (nzchar(stmt)) out <- c(out, stmt)
        buf <- character()
      }
    } else {
      buf <- c(buf, ch)
    }
    i <- i + 1L
  }
  rest <- trimws(paste(buf, collapse = ""))
  if (nzchar(rest)) out <- c(out, rest)
  out
}

read_migration <- function(file) {
  sql <- paste(readLines(file, encoding = "UTF-8", warn = FALSE), collapse = "\n")
  stmts <- split_sql(sql)
  stmts[!grepl("^(BEGIN( TRANSACTION)?|COMMIT|END( TRANSACTION)?)$", stmts, ignore.case = TRUE)]
}

backup_project <- function(con, path, from_version) {
  stamp <- format(Sys.time(), "%Y%m%dT%H%M%SZ", tz = "UTC")
  dest <- sprintf("%s.respaldo-v%03d-%s", path, from_version, stamp)
  k <- 1L
  while (file.exists(dest)) { dest <- sprintf("%s.respaldo-v%03d-%s-%d", path, from_version, stamp, k); k <- k + 1L }
  DBI::dbExecute(con, sprintf("VACUUM INTO '%s'", gsub("'", "''", dest)))
  dest
}

#' Aplica las migraciones pendientes
#'
#' @param con Conexión `SQLite` al proyecto.
#' @param path Ruta del archivo, para el respaldo. `NULL` omite el respaldo
#'   (solo al crear un proyecto nuevo).
#' @param dir Carpeta de migraciones.
#' @return Lista con `from`, `to` y `backup` (ruta del respaldo o `NULL`).
#' @keywords internal
#' @noRd
migrate <- function(con, path = NULL, dir = migrations_dir()) {
  from <- schema_version(con)
  m <- list_migrations(dir)
  target <- if (nrow(m) == 0) 0L else max(m$version)
  if (from > target)
    qda_abort("E_SCHEMA_NEWER", sprintf("El archivo tiene esquema %d y este paquete llega a %d", from, target),
              list(file_version = from, package_version = target))
  pending <- m[m$version > from, , drop = FALSE]
  backup <- NULL
  if (nrow(pending) == 0) return(list(from = from, to = from, backup = NULL))
  if (!is.null(path)) backup <- backup_project(con, path, from)
  for (k in seq_len(nrow(pending))) {
    stmts <- read_migration(pending$file[k])
    DBI::dbExecute(con, "BEGIN IMMEDIATE")
    ok <- FALSE
    tryCatch({
      for (s in stmts) DBI::dbExecute(con, s)
      DBI::dbExecute(con, sprintf("PRAGMA user_version = %d", pending$version[k]))
      if (DBI::dbExistsTable(con, "meta"))
        DBI::dbExecute(con, "INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)",
                       params = list(as.character(pending$version[k])))
      DBI::dbExecute(con, "COMMIT")
      ok <- TRUE
    }, finally = if (!ok) try(DBI::dbExecute(con, "ROLLBACK"), silent = TRUE))
  }
  list(from = from, to = target, backup = backup)
}
