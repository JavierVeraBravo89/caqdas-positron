# Exportación a texto plano para versionar en git (N10).
#
# Estructura de la carpeta:
#   proyecto.json            formato y versión del esquema
#   tablas/<tabla>.jsonl     una fila por línea, ordenadas por clave primaria
#   fuentes/<guid>.txt       texto canónico de cada fuente (fuera del JSON,
#                            para que git muestre diferencias legibles)

# Todas las tablas del archivo, con meta primero. Cada migración que agrega
# tablas queda cubierta sin tocar esta lista; la restauración difiere las
# llaves foráneas, así que el orden no importa.
export_tables <- function(con) {
  tabs <- setdiff(DBI::dbListTables(con), "sqlite_sequence")
  c("meta", sort(setdiff(tabs, "meta")))
}

table_pk <- function(con, table) {
  info <- DBI::dbGetQuery(con, sprintf("PRAGMA table_info(\"%s\")", table))
  pk <- info$name[info$pk > 0][order(info$pk[info$pk > 0])]
  list(columns = info$name, types = toupper(info$type), pk = pk)
}

read_table_sorted <- function(con, table) {
  meta <- table_pk(con, table)
  pk <- if (length(meta$pk)) meta$pk else meta$columns
  DBI::dbGetQuery(con, sprintf("SELECT * FROM \"%s\" ORDER BY %s", table,
                               paste(sprintf("\"%s\"", pk), collapse = ", ")))
}

# Una línea JSON por fila. jsonlite::stream_out escribe las filas de un
# data.frame de una vez y produce las mismas líneas que serializar fila por
# fila (comprobado byte a byte), cien veces más rápido: con 11.000 entradas
# en change_log la exportación tardaba 11 s. Las columnas que no son
# vectores simples (BLOB) siguen por la vía fila a fila.
table_lines <- function(df) {
  if (!nrow(df)) return(character())
  if (any(vapply(df, function(v) is.list(v) || !is.null(attributes(v)), NA)))
    return(vapply(seq_len(nrow(df)), function(i) to_json(lapply(df[i, , drop = FALSE], function(v) v[[1]])), ""))
  tmp <- tempfile(fileext = ".jsonl")
  on.exit(unlink(tmp))
  out <- file(tmp, open = "wb")
  jsonlite::stream_out(df, out, verbose = FALSE, na = "null", null = "null", digits = NA, auto_unbox = TRUE)
  close(out)
  lines <- readLines(tmp, encoding = "UTF-8", warn = FALSE)
  if (length(lines) != nrow(df)) stop("La exportaci\u00f3n por filas no produjo una l\u00ednea por fila")
  lines
}

#' Exportar el proyecto a texto plano
#'
#' Escribe cada tabla como JSON por líneas y el texto de cada fuente como
#' archivo aparte, en un orden estable, para versionar el proyecto en git.
#' [qda_restore_text()] reconstruye un archivo idéntico campo a campo.
#'
#' @param dir Carpeta de destino; se crea si no existe. Los archivos que
#'   escribe se reemplazan.
#' @return La ruta de la carpeta (invisible).
#' @export
qda_export_text <- function(dir) {
  p <- current_project()
  con <- p$con
  dir.create(file.path(dir, "tablas"), recursive = TRUE, showWarnings = FALSE)
  dir.create(file.path(dir, "fuentes"), recursive = TRUE, showWarnings = FALSE)
  unlink(list.files(file.path(dir, "fuentes"), full.names = TRUE))
  writeLines(to_json(list(format = "codifica-texto", format_version = 1L, schema_version = schema_version(con))),
             file.path(dir, "proyecto.json"), useBytes = TRUE)
  for (tb in export_tables(con)) {
    df <- read_table_sorted(con, tb)
    if (tb == "source") {
      Encoding(df$plain_text) <- "UTF-8"
      for (i in seq_len(nrow(df)))
        writeBin(charToRaw(enc2utf8(df$plain_text[i])), file.path(dir, "fuentes", paste0(df$guid[i], ".txt")))
      df$plain_text <- NULL
      df$original_blob <- vapply(df$original_blob, function(b) if (is.null(b)) NA_character_ else
        jsonlite::base64_enc(b), character(1))
    }
    lines <- table_lines(df)
    con_out <- file(file.path(dir, "tablas", paste0(tb, ".jsonl")), open = "wb")
    if (length(lines)) writeBin(charToRaw(paste0(paste(enc2utf8(lines), collapse = "\n"), "\n")), con_out)
    close(con_out)
  }
  invisible(dir)
}

#' Reconstruir un proyecto desde texto plano
#'
#' @param dir Carpeta escrita por [qda_export_text()].
#' @param path Ruta del archivo de proyecto nuevo; no debe existir.
#' @return La ruta del archivo (invisible). No abre el proyecto.
#' @export
qda_restore_text <- function(dir, path) {
  info_file <- file.path(dir, "proyecto.json")
  if (!file.exists(info_file)) qda_abort("E_NOT_FOUND", sprintf("'%s' no es una exportaci\u00f3n de texto", dir))
  info <- jsonlite::fromJSON(info_file)
  # "caqdas-texto" es el nombre anterior del formato, de antes del cambio de nombre.
  if (!isTRUE(info$format %in% c("codifica-texto", "caqdas-texto"))) qda_abort("E_VALIDATION", "Formato de exportaci\u00f3n desconocido")
  if (info$schema_version > latest_schema_version())
    qda_abort("E_SCHEMA_NEWER", "La exportaci\u00f3n es de un esquema m\u00e1s nuevo que el del paquete")
  if (file.exists(path)) qda_abort("E_CONFLICT", sprintf("Ya existe un archivo en '%s'", path))
  con <- db_connect(path)
  ok <- FALSE
  on.exit({
    DBI::dbDisconnect(con)
    if (!ok) unlink(c(path, paste0(path, c("-wal", "-shm"))))
  })
  # Lleva el archivo exactamente a la versión del esquema exportada.
  tmp <- tempfile("migr")
  dir.create(tmp)
  m <- list_migrations()
  file.copy(m$file[m$version <= info$schema_version], tmp)
  migrate(con, path = NULL, dir = tmp)
  DBI::dbExecute(con, "BEGIN IMMEDIATE")
  DBI::dbExecute(con, "PRAGMA defer_foreign_keys = ON")
  for (tb in export_tables(con)) {
    f <- file.path(dir, "tablas", paste0(tb, ".jsonl"))
    if (!file.exists(f)) next
    lines <- readLines(f, encoding = "UTF-8", warn = FALSE)
    lines <- lines[nzchar(lines)]
    if (!length(lines)) next
    meta <- table_pk(con, tb)
    rows <- lapply(lines, function(l) jsonlite::fromJSON(l, simplifyVector = FALSE))
    cols <- meta$columns
    by_col <- lapply(cols, function(cn) {
      type <- meta$types[match(cn, cols)]
      vals <- lapply(rows, function(r) r[[cn]])
      if (tb == "source" && cn == "plain_text") {
        return(vapply(rows, function(r) {
          b <- readBin(file.path(dir, "fuentes", paste0(r$guid, ".txt")), "raw",
                       file.info(file.path(dir, "fuentes", paste0(r$guid, ".txt")))$size)
          t <- rawToChar(b); Encoding(t) <- "UTF-8"; t
        }, character(1)))
      }
      if (type == "BLOB") {
        return(blob::as_blob(lapply(vals, function(v) if (is.null(v)) NULL else jsonlite::base64_dec(v))))
      }
      if (type == "INTEGER") return(vapply(vals, function(v) if (is.null(v)) NA_integer_ else as.integer(v), integer(1)))
      vapply(vals, function(v) if (is.null(v)) NA_character_ else enc2utf8(as.character(v)), character(1))
    })
    verb <- if (tb == "meta") "INSERT OR REPLACE" else "INSERT"
    sql <- sprintf("%s INTO \"%s\" (%s) VALUES (%s)", verb, tb,
                   paste(sprintf("\"%s\"", cols), collapse = ", "), qmarks(length(cols)))
    DBI::dbExecute(con, sql, params = by_col)
  }
  DBI::dbExecute(con, "COMMIT")
  ok <- TRUE
  invisible(normalizePath(path, winslash = "/"))
}
