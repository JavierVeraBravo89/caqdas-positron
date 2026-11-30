# Motor de migraciones (ítem N2).
#
# Cada archivo inst/migraciones/NNN-*.sql lleva el esquema de la versión NNN-1
# a la NNN. Los archivos publicados no se editan. El motor:
#   1. lee PRAGMA user_version antes que nada;
#   2. si hay migraciones pendientes, respalda el archivo con VACUUM INTO;
#   3. aplica cada migración dentro de una transacción propia (las sentencias
#      BEGIN y COMMIT del archivo se descartan);
#   4. es idempotente: sin migraciones pendientes no hace nada.

migrations_dir <- function() system.file("migraciones", package = "codifica", mustWork = TRUE)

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
  lines <- readLines(file, encoding = "UTF-8", warn = FALSE)
  stmts <- split_sql(paste(lines, collapse = "\n"))
  stmts <- stmts[!grepl("^(BEGIN( TRANSACTION)?|COMMIT|END( TRANSACTION)?)$", stmts, ignore.case = TRUE)]
  # Las migraciones que reconstruyen tablas (procedimiento de 12 pasos de
  # SQLite) declaran "-- qda-migracion: foreign_keys=off". Los PRAGMA del
  # archivo se descartan: el motor los gestiona fuera de la transacci\u00f3n.
  fk_off <- any(grepl("^--\\s*qda-migracion:\\s*foreign_keys\\s*=\\s*off\\s*$", lines, ignore.case = TRUE))
  stmts <- stmts[!grepl("^PRAGMA\\s+(foreign_keys|user_version)\\b", stmts, ignore.case = TRUE)]
  structure(stmts, foreign_keys_off = fk_off)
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
  for (k in seq_len(nrow(pending))) apply_migration(con, pending$file[k], pending$version[k])
  # La 004 libera espacio; sin VACUUM el archivo no se achica.
  if (from >= 1L && from < 4L && target >= 4L) DBI::dbExecute(con, "VACUUM")
  list(from = from, to = target, backup = backup)
}

# Aplica una migraci\u00f3n en su propia transacci\u00f3n. Con la marca
# foreign_keys=off: PRAGMA foreign_keys = OFF antes de BEGIN (dentro de una
# transacci\u00f3n no tiene efecto), PRAGMA foreign_key_check antes de COMMIT
# (ROLLBACK si devuelve filas) y PRAGMA foreign_keys = ON pase lo que pase.
apply_migration <- function(con, file, version) {
  stmts <- read_migration(file)
  fk_off <- isTRUE(attr(stmts, "foreign_keys_off"))
  if (fk_off) {
    DBI::dbExecute(con, "PRAGMA foreign_keys = OFF")
    on.exit(DBI::dbExecute(con, "PRAGMA foreign_keys = ON"), add = TRUE)
  }
  DBI::dbExecute(con, "BEGIN IMMEDIATE")
  ok <- FALSE
  tryCatch({
    for (s in stmts) DBI::dbExecute(con, s)
    if (fk_off) {
      bad <- DBI::dbGetQuery(con, "PRAGMA foreign_key_check")
      if (nrow(bad) > 0)
        stop(sprintf("La migraci\u00f3n %03d deja %d referencias rotas (tabla %s)",
                     version, nrow(bad), paste(unique(bad$table), collapse = ", ")))
    }
    hook <- migration_hooks[[as.character(version)]]
    if (!is.null(hook)) hook(con)
    DBI::dbExecute(con, sprintf("PRAGMA user_version = %d", version))
    if (DBI::dbExistsTable(con, "meta"))
      DBI::dbExecute(con, "INSERT OR REPLACE INTO meta (key, value) VALUES ('schema_version', ?)",
                     params = list(as.character(version)))
    DBI::dbExecute(con, "COMMIT")
    ok <- TRUE
  }, finally = if (!ok) try(DBI::dbExecute(con, "ROLLBACK"), silent = TRUE))
  invisible(TRUE)
}

# Pasos de migraci\u00f3n que no se pueden escribir en SQL. Corren dentro de la
# transacci\u00f3n de su migraci\u00f3n, despu\u00e9s de las sentencias del archivo.
migration_hooks <- list(
  "4" = function(con) {
    rows <- DBI::dbGetQuery(con, "SELECT guid, original_blob FROM source
                                  WHERE original_blob IS NOT NULL AND original_compression IS NULL")
    for (i in seq_len(nrow(rows))) {
      b <- rows$original_blob[[i]]
      DBI::dbExecute(con, "UPDATE source SET original_blob = ?, original_compression = 'gzip' WHERE guid = ?",
                     params = list(blob::as_blob(list(compress_original(b))), rows$guid[i]))
    }
  }
)
