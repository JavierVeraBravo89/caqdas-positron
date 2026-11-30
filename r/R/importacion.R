# Importación de formatos (etapa A, I1-I5 del contrato 0.2).
#
# Convierte Word, ODT, RTF y HTML con Pandoc (el que trae Quarto en Positron,
# o cualquier otro que encuentre), PDF con 'pdftools' y subtítulos SRT y VTT
# en R puro. Toda conversión termina en el texto canónico de siempre: UTF-8,
# saltos LF, sin BOM. El archivo original se guarda tal cual en la fuente.

import_formats <- c("txt", "md", "docx", "odt", "rtf", "html", "pdf", "srt", "vtt")

format_by_ext <- c(
  txt = "txt", text = "txt", md = "md", markdown = "md", docx = "docx", odt = "odt", rtf = "rtf",
  html = "html", htm = "html", xhtml = "html", pdf = "pdf", srt = "srt", vtt = "vtt"
)

# Formato de un archivo: el pedido o, con "auto", el de su extensión. Devuelve
# NULL si no hay uno admitido.
resolve_format <- function(path, format = "auto") {
  if (is.null(format) || identical(format, "auto")) {
    ext <- tolower(tools::file_ext(path))
    if (!nzchar(ext)) return("txt")
    f <- format_by_ext[ext]
    if (is.na(f)) return(NULL)
    return(unname(f))
  }
  if (!isTRUE(format %in% import_formats))
    qda_abort("E_VALIDATION", sprintf("Formato desconocido: '%s'", format), list(param = "format"))
  format
}

unsupported_reason <- function(path) {
  ext <- tolower(tools::file_ext(path))
  why <- media_unsupported[ext]
  if (!is.na(why)) return(sprintf("formato no admitido: .%s (%s)", ext, why))
  sprintf("formato no admitido: .%s", ext)
}

# Dependencias externas ---------------------------------------------------

missing_dependency <- function(what, needed_for, install) {
  qda_abort("E_MISSING_DEPENDENCY",
            sprintf("Falta %s para leer archivos %s. %s", what, needed_for, install),
            list(dependency = what, needed_for = needed_for, install = install))
}

# Pandoc: opción codifica.pandoc, variables de entorno, PATH y el Quarto que
# trae Positron (o uno instalado aparte).
pandoc_candidates <- function() {
  exe <- if (.Platform$OS.type == "windows") "pandoc.exe" else "pandoc"
  quarto_exe <- if (.Platform$OS.type == "windows") "quarto.exe" else "quarto"
  out <- c(getOption("codifica.pandoc"), Sys.getenv("QDA_PANDOC"), Sys.getenv("RSTUDIO_PANDOC"))
  out <- c(out, Sys.which("pandoc"))
  quarto_bins <- c(Sys.getenv("QUARTO_PATH"), Sys.which("quarto"))
  roots <- character()
  for (q in quarto_bins[nzchar(quarto_bins)]) {
    q <- tryCatch(normalizePath(q, mustWork = FALSE), error = function(e) q)
    if (dir.exists(q)) roots <- c(roots, q) else roots <- c(roots, dirname(dirname(q)))
  }
  if (.Platform$OS.type == "windows") {
    pf <- c(Sys.getenv("ProgramFiles"), Sys.getenv("LOCALAPPDATA"))
    pf <- pf[nzchar(pf)]
    roots <- c(roots, file.path(pf, "Positron", "resources", "app", "quarto"),
               file.path(pf, "Programs", "Positron", "resources", "app", "quarto"),
               file.path(pf, "Quarto"))
  } else if (Sys.info()[["sysname"]] == "Darwin") {
    roots <- c(roots, "/Applications/Positron.app/Contents/Resources/app/quarto",
               "/Applications/quarto")
  } else {
    roots <- c(roots, "/usr/lib/positron/resources/app/quarto", "/usr/share/positron/resources/app/quarto",
               "/opt/positron/resources/app/quarto", "/opt/quarto")
  }
  for (r in unique(roots)) {
    tools_dir <- file.path(r, "bin", "tools")
    out <- c(out, file.path(tools_dir, exe), file.path(tools_dir, c("x86_64", "aarch64"), exe))
  }
  out <- out[!is.na(out) & nzchar(out)]
  unique(out)
}

find_pandoc <- function() {
  if (!is.null(.qda$pandoc) && file.exists(.qda$pandoc)) return(.qda$pandoc)
  for (p in pandoc_candidates()) {
    if (file.exists(p) && !dir.exists(p)) {
      .qda$pandoc <- p
      return(p)
    }
  }
  NULL
}

require_pandoc <- function(fmt) {
  p <- find_pandoc()
  if (is.null(p))
    missing_dependency("Pandoc", toupper(fmt),
      paste("Positron lo trae con Quarto; si no lo encuentra, instale Quarto (https://quarto.org)",
            "o Pandoc (https://pandoc.org) e indique su ruta con options(codifica.pandoc = ...)."))
  p
}

has_pkg <- function(pkg) {
  f <- getOption("codifica.has_pkg")
  if (is.function(f)) return(isTRUE(f(pkg)))
  requireNamespace(pkg, quietly = TRUE)
}

# Conversión ---------------------------------------------------------------

# Texto canónico a partir de texto ya decodificado: saltos LF, sin BOM, sin
# espacios al final de las líneas ni más de una línea en blanco seguida.
tidy_text <- function(txt) {
  txt <- enc2utf8(txt)
  txt <- sub("^\ufeff", "", txt)
  txt <- gsub("\r\n?", "\n", txt)
  txt <- gsub("\f", "\n", txt, fixed = TRUE)
  txt <- gsub("[ \t\u00a0]+\n", "\n", txt, perl = TRUE)
  txt <- gsub("\n{3,}", "\n\n", txt, perl = TRUE)
  txt <- sub("^\n+", "", txt)
  txt <- sub("[ \t\n]+$", "", txt, perl = TRUE)
  txt
}

read_utf8_file <- function(path) {
  b <- readBin(path, "raw", file.info(path)$size)
  t <- canonical_text(b)
  if (is.null(t)) stop("la salida de la conversi\u00f3n no es UTF-8 v\u00e1lido")
  t
}

convert_pandoc <- function(path, fmt) {
  pandoc <- require_pandoc(fmt)
  out <- tempfile(fileext = ".txt")
  on.exit(unlink(out))
  from <- switch(fmt, docx = "docx", odt = "odt", rtf = "rtf", html = "html")
  args <- c("-f", from, "-t", "plain", "--wrap=none", "-o", shQuote(out), shQuote(path))
  msg <- suppressWarnings(system2(pandoc, args, stdout = TRUE, stderr = TRUE))
  status <- attr(msg, "status") %||% 0L
  if (status != 0 || !file.exists(out))
    stop(sprintf("Pandoc no pudo leer el archivo: %s", paste(msg, collapse = " ")))
  warnings <- msg[nzchar(trimws(msg))]
  txt <- read_utf8_file(out)
  # Las tablas salen como texto alineado; se quitan las líneas de guiones.
  txt <- gsub("(^|\n)[ \t]*-{3,}[- \t]*(?=\n|$)", "\\1", txt, perl = TRUE)
  list(text = txt, warnings = as.character(warnings))
}

convert_pdf <- function(path) {
  if (has_pkg("pdftools")) {
    pages <- tryCatch(pdftools::pdf_text(path), error = function(e)
      stop(sprintf("no se pudo leer el PDF: %s", conditionMessage(e))))
    pages <- enc2utf8(pages)
  } else {
    missing_dependency("el paquete pdftools", "PDF", "Inst\u00e1lelo con install.packages(\"pdftools\").")
  }
  empty <- which(!nzchar(trimws(pages)))
  warnings <- character()
  if (length(empty) && length(empty) < length(pages))
    warnings <- sprintf("%d de %d p\u00e1ginas no tienen texto (posiblemente escaneadas): %s",
                        length(empty), length(pages), paste(empty, collapse = ", "))
  # pdf_text conserva la disposición con espacios; se recortan los márgenes.
  pages <- vapply(pages, function(pg) {
    l <- strsplit(pg, "\n", fixed = TRUE)[[1]]
    l <- sub("^[ \t]+", "", sub("[ \t]+$", "", l))
    paste(l, collapse = "\n")
  }, character(1), USE.NAMES = FALSE)
  list(text = paste(pages[nzchar(trimws(pages))], collapse = "\n\n"), warnings = warnings)
}

# Subtítulos: se conserva el texto de cada intervención, una por párrafo, y el
# hablante de las etiquetas <v Nombre> de VTT queda como «Nombre: texto». Las
# marcas de tiempo se descartan (la sincronía con el medio llega en la etapa B).
convert_subtitles <- function(path, fmt) {
  txt <- read_utf8_or_stop(path)
  blocks <- strsplit(txt, "\n[ \t]*\n+", perl = TRUE)[[1]]
  time_re <- "^\\s*(\\d+:)?\\d{1,2}:\\d{2}[.,]\\d{1,3}\\s*-->"
  cues <- character()
  n_time <- 0L
  for (b in blocks) {
    lines <- strsplit(b, "\n", fixed = TRUE)[[1]]
    lines <- lines[nzchar(trimws(lines))]
    if (!length(lines)) next
    if (fmt == "vtt" && grepl("^(WEBVTT|NOTE|STYLE|REGION)\\b", lines[1])) next
    k <- grep(time_re, lines, perl = TRUE)
    if (!length(k)) next
    n_time <- n_time + 1L
    body <- lines[-seq_len(k[1])]
    if (!length(body)) next
    body <- paste(trimws(body), collapse = " ")
    body <- gsub("<v(?:\\.[^ >]*)?\\s+([^>]+)>", "\\1: ", body, perl = TRUE)
    body <- gsub("<[^>]*>", "", body, perl = TRUE)
    body <- gsub("\\{\\\\[^}]*\\}", "", body, perl = TRUE)
    body <- gsub("&amp;", "&", gsub("&lt;", "<", gsub("&gt;", ">", gsub("&nbsp;", " ", body, fixed = TRUE),
                 fixed = TRUE), fixed = TRUE), fixed = TRUE)
    body <- gsub("[ \t]+", " ", trimws(body))
    if (nzchar(body)) cues <- c(cues, body)
  }
  warnings <- if (n_time > 0) "Se descartaron las marcas de tiempo; el texto queda como una intervenci\u00f3n por p\u00e1rrafo." else character()
  list(text = paste(cues, collapse = "\n\n"), warnings = warnings)
}

read_utf8_or_stop <- function(path) {
  b <- readBin(path, "raw", file.info(path)$size)
  t <- canonical_text(b)
  if (is.null(t)) stop("el archivo no es texto UTF-8 v\u00e1lido")
  t
}

# Convierte un archivo a texto canónico. Devuelve list(text, warnings, bytes).
# Los fallos de lectura son errores comunes de R (el llamador decide si
# omiten el archivo); la falta de una dependencia es E_MISSING_DEPENDENCY.
convert_file <- function(path, fmt) {
  bytes <- readBin(path, "raw", file.info(path)$size)
  res <- switch(fmt,
    txt = , md = {
      t <- canonical_text(bytes)
      if (is.null(t)) stop("el archivo no es texto UTF-8 v\u00e1lido")
      list(text = t, warnings = character())
    },
    docx = , odt = , rtf = , html = convert_pandoc(path, fmt),
    pdf = convert_pdf(path),
    srt = , vtt = convert_subtitles(path, fmt)
  )
  # El texto plano y Markdown se guardan tal cual (0.1); lo convertido se ordena.
  if (!fmt %in% c("txt", "md")) res$text <- tidy_text(res$text)
  res$bytes <- bytes
  res
}

check_file <- function(path, arg = "path") {
  check_string(path, arg)
  if (!file.exists(path) || dir.exists(path))
    qda_abort("E_NOT_FOUND", sprintf("No existe el archivo '%s'", path), list(path = path))
  invisible(path)
}

# Vista previa -------------------------------------------------------------

#' Vista previa de la importación de un archivo
#'
#' Convierte el archivo como lo haría [qda_import_text()], sin escribir en el
#' proyecto, y muestra el comienzo del texto que quedaría como fuente.
#'
#' @param path Ruta del archivo.
#' @param format Formato (`"auto"`, `"txt"`, `"md"`, `"docx"`, `"odt"`,
#'   `"rtf"`, `"html"`, `"pdf"`, `"srt"` o `"vtt"`). Con `"auto"` se deduce
#'   de la extensión.
#' @return Lista con `path`, `format`, `n_codepoints`, `text_head` (primeros
#'   2000 puntos de código) y `warnings`.
#' @export
qda_import_preview <- function(path, format = "auto") {
  check_file(path)
  fmt <- resolve_format(path, format)
  if (is.null(fmt))
    qda_abort("E_UNSUPPORTED_FORMAT", sprintf("No se puede importar '%s': %s", basename(path), unsupported_reason(path)),
              list(path = path, supported = as.list(import_formats)))
  res <- tryCatch(convert_file(path, fmt), error = function(e) if (inherits(e, "qda_error")) stop(e) else
    qda_abort("E_UNSUPPORTED_FORMAT", sprintf("No se pudo leer '%s' como %s: %s", basename(path), fmt, conditionMessage(e)),
              list(path = path, format = fmt)))
  if (!nzchar(trimws(res$text)))
    qda_abort("E_EMPTY_IMPORT", empty_message(fmt, path), list(path = path, format = fmt))
  list(path = path, format = fmt, n_codepoints = nchar(res$text, type = "chars"),
       text_head = substr(res$text, 1L, 2000L), warnings = as.list(res$warnings))
}

empty_message <- function(fmt, path) {
  if (fmt == "pdf") sprintf("'%s' no tiene capa de texto (posiblemente es un escaneo); hace falta OCR, que llega en la etapa C.", basename(path))
  else sprintf("'%s' no tiene texto que importar.", basename(path))
}

# Planillas ----------------------------------------------------------------

table_ext <- function(path) tolower(tools::file_ext(path))

# Decodifica un CSV: UTF-8 (con o sin BOM) o, si no lo es, Windows-1252.
csv_text <- function(path) {
  b <- readBin(path, "raw", file.info(path)$size)
  t <- canonical_text(b)
  if (is.null(t)) {
    t <- iconv(rawToChar(b[b != as.raw(0)]), from = "windows-1252", to = "UTF-8")
    if (is.na(t)) qda_abort("E_UNSUPPORTED_FORMAT", "No se reconoce la codificaci\u00f3n del CSV", list(path = path))
    t <- gsub("\r\n?", "\n", t)
  }
  t
}

guess_sep <- function(txt, ext) {
  if (ext == "tsv") return("\t")
  first <- strsplit(txt, "\n", fixed = TRUE)[[1]]
  first <- first[nzchar(first)][1]
  if (is.na(first)) return(",")
  counts <- vapply(c(",", ";", "\t", "|"), function(s) lengths(regmatches(first, gregexpr(s, first, fixed = TRUE))), 1L)
  names(counts)[which.max(counts)]
}

# Formato de una columna de Excel leída con tipos adivinados, como texto.
excel_col_text <- function(x) {
  if (inherits(x, "POSIXt")) {
    out <- rep(NA_character_, length(x))
    ok <- !is.na(x)
    midnight <- all(format(x[ok], "%H:%M:%S", tz = "UTC") == "00:00:00")
    out[ok] <- format(x[ok], if (midnight) "%Y-%m-%d" else "%Y-%m-%dT%H:%M:%S", tz = "UTC")
    return(out)
  }
  if (is.logical(x)) return(ifelse(is.na(x), NA_character_, ifelse(x, "TRUE", "FALSE")))
  if (is.numeric(x)) {
    out <- rep(NA_character_, length(x))
    ok <- !is.na(x)
    out[ok] <- vapply(x[ok], function(v) format(v, digits = 15, scientific = FALSE, trim = TRUE), "")
    return(out)
  }
  if (is.list(x)) return(vapply(x, function(v) if (is.null(v) || (length(v) == 1 && is.na(v))) NA_character_ else
    excel_col_text(v)[1], ""))
  enc2utf8(as.character(x))
}

# Lee una planilla completa como tabla de texto. Devuelve list(df, sheets, sheet).
read_table_file <- function(path, sheet = NULL) {
  check_file(path)
  ext <- table_ext(path)
  if (ext %in% c("csv", "tsv", "txt")) {
    txt <- csv_text(path)
    sep <- guess_sep(txt, ext)
    df <- tryCatch(utils::read.table(text = txt, sep = sep, header = TRUE, quote = "\"", comment.char = "",
                                     colClasses = "character", na.strings = character(), check.names = FALSE,
                                     fill = TRUE, strip.white = FALSE, blank.lines.skip = TRUE,
                                     encoding = "UTF-8"),
                   error = function(e) qda_abort("E_UNSUPPORTED_FORMAT",
                     sprintf("No se pudo leer el CSV: %s", conditionMessage(e)), list(path = path)))
    for (j in seq_along(df)) Encoding(df[[j]]) <- "UTF-8"
    return(list(df = df, sheets = list(), sheet = ""))
  }
  if (ext %in% c("xlsx", "xls", "xlsm")) {
    if (!has_pkg("readxl"))
      missing_dependency("el paquete readxl", "Excel", "Inst\u00e1lelo con install.packages(\"readxl\").")
    sheets <- tryCatch(readxl::excel_sheets(path), error = function(e)
      qda_abort("E_UNSUPPORTED_FORMAT", sprintf("No se pudo leer el Excel: %s", conditionMessage(e)), list(path = path)))
    if (is.null(sheet) || !nzchar(sheet)) sheet <- sheets[1]
    if (!sheet %in% sheets)
      qda_abort("E_NOT_FOUND", sprintf("La planilla no tiene la hoja '%s'", sheet), list(sheet = sheet, sheets = as.list(sheets)))
    raw <- suppressWarnings(readxl::read_excel(path, sheet = sheet, col_types = NULL, .name_repair = "minimal"))
    df <- as.data.frame(lapply(raw, excel_col_text), stringsAsFactors = FALSE, optional = TRUE)
    names(df) <- names(raw)
    return(list(df = df, sheets = as.list(sheets), sheet = sheet))
  }
  if (ext == "ods")
    qda_abort("E_UNSUPPORTED_FORMAT", "Las planillas .ods a\u00fan no se leen; gu\u00e1rdela como .xlsx o .csv.", list(path = path))
  qda_abort("E_UNSUPPORTED_FORMAT", sprintf("'%s' no es una planilla CSV o Excel", basename(path)), list(path = path))
}

fix_names <- function(nms) {
  nms <- enc2utf8(trimws(nms))
  nms[is.na(nms)] <- ""
  for (j in which(!nzchar(nms))) nms[j] <- sprintf("columna_%d", j)
  make.unique(nms, sep = "_")
}

clean_table <- function(df) {
  names(df) <- fix_names(names(df))
  for (j in seq_along(df)) {
    v <- df[[j]]
    v[!is.na(v) & !nzchar(trimws(v))] <- NA_character_
    df[[j]] <- v
  }
  keep <- rowSums(!is.na(df)) > 0
  df[keep, , drop = FALSE]
}

bool_true <- c("true", "verdadero", "s\u00ed", "si", "yes", "1", "t", "v", "s")
bool_false <- c("false", "falso", "no", "0", "n")

date_re <- "^\\d{4}-\\d{2}-\\d{2}$"
datetime_re <- "^\\d{4}-\\d{2}-\\d{2}[T ]\\d{2}:\\d{2}(:\\d{2}(\\.\\d+)?)?(Z|[+-]\\d{2}:?\\d{2})?$"
dmy_re <- "^\\d{1,2}[/-]\\d{1,2}[/-]\\d{4}$"
int_re <- "^[+-]?\\d+$"
float_re <- "^[+-]?(\\d+([.,]\\d*)?|[.,]\\d+)([eE][+-]?\\d+)?$"

infer_type <- function(v) {
  v <- trimws(v[!is.na(v)])
  if (!length(v)) return("Text")
  lv <- tolower(v)
  if (all(grepl(int_re, v))) return("Integer")
  if (all(lv %in% c(bool_true, bool_false))) return("Boolean")
  if (all(grepl(float_re, v))) return("Float")
  if (all(grepl(date_re, v) | grepl(dmy_re, v)) && all(!is.na(parse_date(v)))) return("Date")
  if (all(grepl(datetime_re, v) | grepl(date_re, v)) && any(grepl(datetime_re, v))) return("DateTime")
  "Text"
}

parse_date <- function(v) {
  out <- rep(NA_character_, length(v))
  iso <- grepl(date_re, v)
  d <- as.Date(v[iso], format = "%Y-%m-%d")
  out[iso] <- format(d, "%Y-%m-%d")
  dmy <- grepl(dmy_re, v)
  d <- as.Date(gsub("-", "/", v[dmy]), format = "%d/%m/%Y")
  out[dmy] <- format(d, "%Y-%m-%d")
  out
}

# Convierte un valor de texto al formato en que se guarda según el tipo.
# Devuelve NA si no se puede convertir.
convert_value <- function(v, type) {
  v <- trimws(v)
  switch(type,
    Text = v,
    Boolean = { l <- tolower(v); if (l %in% bool_true) "TRUE" else if (l %in% bool_false) "FALSE" else NA_character_ },
    Integer = if (grepl(int_re, v)) as.character(as.integer(v)) else NA_character_,
    Float = {
      if (!grepl(float_re, v)) NA_character_
      else format(as.numeric(sub(",", ".", v, fixed = TRUE)), digits = 15, scientific = FALSE, trim = TRUE)
    },
    Date = parse_date(v),
    DateTime = {
      if (grepl(date_re, v)) paste0(v, "T00:00:00")
      else if (grepl(datetime_re, v)) sub(" ", "T", v, fixed = TRUE)
      else NA_character_
    })
}

#' Vista previa de una planilla
#'
#' Lee un CSV (separado por comas, punto y coma o tabuladores; UTF-8 o
#' Windows-1252) o un Excel (`.xlsx`, `.xls`) y propone el tipo de cada
#' columna para [qda_import_table()].
#'
#' @param path Ruta de la planilla.
#' @param sheet Hoja de Excel; por omisión, la primera.
#' @return Lista con `path`, `sheets`, `sheet`, `n_rows`, `columns` (nombre,
#'   tipo propuesto, faltantes, distintos y ejemplos) y `rows` (hasta 10).
#' @export
qda_table_preview <- function(path, sheet = NULL) {
  t <- read_table_file(path, sheet)
  df <- clean_table(t$df)
  if (!ncol(df) || !nrow(df))
    qda_abort("E_EMPTY_IMPORT", sprintf("La planilla '%s' no tiene filas con datos", basename(path)), list(path = path))
  cols <- lapply(names(df), function(nm) {
    v <- df[[nm]]
    ex <- unique(v[!is.na(v)])
    ex <- utils::head(ex, 5)
    ex <- ifelse(nchar(ex) > 80, paste0(substr(ex, 1, 79), "\u2026"), ex)
    list(name = nm, inferred_type = infer_type(v), n_missing = sum(is.na(v)),
         n_distinct = length(unique(v[!is.na(v)])), examples = as.list(ex))
  })
  rows <- lapply(seq_len(min(10L, nrow(df))), function(i)
    lapply(df[i, , drop = TRUE], function(v) if (is.na(v)) NULL else v))
  rows <- lapply(rows, unname)
  list(path = path, sheets = t$sheets, sheet = t$sheet, n_rows = nrow(df), columns = cols, rows = rows)
}

# Casos y variables (ayudantes internos; el hilo de análisis tiene las
# funciones públicas case.* y variable.*).

imp_case_by_name <- function(con, name) {
  df <- DBI::dbGetQuery(con, "SELECT guid FROM \"case\" WHERE name = ? AND deleted_at IS NULL ORDER BY created_at",
                        params = list(name))
  if (nrow(df)) df$guid[1] else NULL
}

imp_case_live <- function(con, guid) {
  check_guid(guid, "case_guid")
  df <- DBI::dbGetQuery(con, "SELECT guid FROM \"case\" WHERE guid = ? AND deleted_at IS NULL", params = list(guid))
  if (!nrow(df)) qda_abort("E_NOT_FOUND", sprintf("No existe el caso %s", guid), list(guid = guid))
  invisible(guid)
}

imp_case_create <- function(ctx, name) {
  g <- new_guid()
  DBI::dbExecute(ctx$con, "INSERT INTO \"case\" (guid, name, description, created_by, created_at, modified_by, modified_at)
                           VALUES (?, ?, NULL, ?, ?, ?, ?)", params = list(g, name, ctx$user, ctx$now, ctx$user, ctx$now))
  log_change(ctx, "case", g, "import", after = list(name = name))
  g
}

imp_case_add_source <- function(ctx, case_guid, source_guid) {
  n <- DBI::dbExecute(ctx$con, "INSERT OR IGNORE INTO case_member (case_guid, target_type, target_guid) VALUES (?, 'source', ?)",
                      params = list(case_guid, source_guid))
  if (n > 0) log_change(ctx, "case_member", case_guid, "create", after = list(target_type = "source", target_guid = source_guid))
}

imp_touch_case <- function(ctx, case_guid) {
  DBI::dbExecute(ctx$con, "UPDATE \"case\" SET modified_by = ?, modified_at = ? WHERE guid = ?",
                 params = list(ctx$user, ctx$now, case_guid))
}

imp_insert_source <- function(ctx, name, txt, fmt, bytes) {
  g <- new_guid()
  sha <- text_sha256(txt)
  n <- nchar(txt, type = "chars")
  DBI::dbExecute(ctx$con,
    "INSERT INTO source (guid, name, description, plain_text, sha256, n_codepoints, original_format,
       original_blob, original_compression, created_by, created_at, modified_by, modified_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
    params = list(g, name, txt, sha, n, fmt, list(compress_original(bytes)), if (length(bytes)) "gzip" else NA_character_,
                  ctx$user, ctx$now, ctx$user, ctx$now))
  log_change(ctx, "source", g, "import", after = list(name = name, sha256 = sha, n_codepoints = n))
  g
}

#' Importar una planilla o encuesta
#'
#' Cada fila crea o actualiza un caso cuyo nombre es el valor de
#' `id_column`. Las columnas de texto se vuelven fuentes que quedan como
#' miembros del caso; las columnas de variables, valores del caso.
#'
#' @param spec Lista con `path`, `sheet` (opcional), `id_column`,
#'   `text_columns`, `variable_columns` (lista de `list(column, type)`) y
#'   `source_naming` (`"per_cell"`: una fuente por fila y columna de texto,
#'   llamada «id – columna»; `"per_row"`: una fuente por fila con cada
#'   columna como párrafo titulado).
#' @return Lista con `cases_created`, `cases_updated`, `sources`
#'   (resumen de las fuentes creadas), `variables` (GUID) y `skipped_rows`.
#' @export
qda_import_table <- function(spec) {
  p <- current_project()
  con <- p$con
  if (!is.list(spec)) qda_abort("E_VALIDATION", "'spec' debe ser una lista")
  check_string(spec$id_column, "id_column")
  text_cols <- as.character(unlist(spec$text_columns))
  var_specs <- spec$variable_columns %||% list()
  if (is.data.frame(var_specs)) var_specs <- lapply(seq_len(nrow(var_specs)), function(i) as.list(var_specs[i, ]))
  var_cols <- vapply(var_specs, function(v) as.character(v$column), "")
  var_types <- vapply(var_specs, function(v) as.character(v$type), "")
  naming <- spec$source_naming %||% "per_cell"
  if (!naming %in% c("per_cell", "per_row")) qda_abort("E_VALIDATION", "'source_naming' debe ser 'per_cell' o 'per_row'")
  bad_type <- setdiff(var_types, c("Text", "Boolean", "Integer", "Float", "Date", "DateTime"))
  if (length(bad_type)) qda_abort("E_VALIDATION", sprintf("Tipo de variable desconocido: %s", bad_type[1]))
  if (!length(text_cols) && !length(var_cols))
    qda_abort("E_VALIDATION", "Elija al menos una columna de texto o de variables")

  t <- read_table_file(spec$path, spec$sheet)
  df <- t$df
  names(df) <- fix_names(names(df))
  all_cols <- c(spec$id_column, text_cols, var_cols)
  missing_cols <- setdiff(all_cols, names(df))
  if (length(missing_cols))
    qda_abort("E_NOT_FOUND", sprintf("La planilla no tiene la columna '%s'", missing_cols[1]),
              list(columns = as.list(missing_cols)))
  if (spec$id_column %in% c(text_cols, var_cols) || anyDuplicated(c(text_cols, var_cols)))
    qda_abort("E_VALIDATION", "Cada columna puede tener un solo papel (identificador, texto o variable)")

  # Filas: se omiten las vacías y las de identificador vacío o repetido.
  skipped <- list()
  ids <- trimws(df[[spec$id_column]])
  use <- logical(nrow(df))
  seen <- character()
  for (i in seq_len(nrow(df))) {
    vals <- unlist(df[i, c(text_cols, var_cols), drop = TRUE])
    if (is.na(ids[i]) || !nzchar(ids[i])) {
      if (any(!is.na(vals) & nzchar(trimws(vals))))
        skipped[[length(skipped) + 1]] <- list(row = i, reason = "sin identificador")
      next
    }
    if (ids[i] %in% seen) {
      skipped[[length(skipped) + 1]] <- list(row = i, reason = sprintf("identificador repetido: '%s'", ids[i]))
      next
    }
    seen <- c(seen, ids[i])
    use[i] <- TRUE
  }
  rows <- which(use)
  if (!length(rows))
    qda_abort("E_EMPTY_IMPORT", "La planilla no tiene filas con identificador", list(path = spec$path))

  # Variables existentes: se reutilizan si el tipo coincide.
  existing_vars <- DBI::dbGetQuery(con, "SELECT guid, name, type FROM variable WHERE deleted_at IS NULL")
  for (k in seq_along(var_cols)) {
    i <- match(var_cols[k], existing_vars$name)
    if (!is.na(i) && existing_vars$type[i] != var_types[k])
      qda_abort("E_CONFLICT", sprintf("Ya existe la variable '%s' con tipo %s", var_cols[k], existing_vars$type[i]),
                list(variable = var_cols[k], type = existing_vars$type[i]))
  }
  deleted_var <- DBI::dbGetQuery(con, "SELECT name FROM variable WHERE deleted_at IS NOT NULL")$name
  clash <- intersect(var_cols[!var_cols %in% existing_vars$name], deleted_var)
  if (length(clash))
    qda_abort("E_CONFLICT", sprintf("La variable '%s' existi\u00f3 y fue borrada; use otro nombre de columna", clash[1]),
              list(variable = clash[1]))

  # Valores de variables: todo se convierte antes de escribir; un valor que no
  # cabe en el tipo elegido detiene la importación con la lista de celdas.
  converted <- list()
  bad_cells <- list()
  for (k in seq_along(var_cols)) {
    v <- df[[var_cols[k]]][rows]
    out <- rep(NA_character_, length(v))
    for (j in seq_along(v)) {
      if (is.na(v[j]) || !nzchar(trimws(v[j]))) next
      out[j] <- convert_value(v[j], var_types[k])
      if (is.na(out[j]))
        bad_cells[[length(bad_cells) + 1]] <- list(row = rows[j], column = var_cols[k], value = v[j], type = var_types[k])
    }
    converted[[var_cols[k]]] <- out
  }
  if (length(bad_cells)) {
    first <- bad_cells[[1]]
    qda_abort("E_VALIDATION",
              sprintf("%d valores no son del tipo elegido; por ejemplo, '%s' en la columna '%s' (fila %d) no es %s. Cambie el tipo a Text o corrija la planilla.",
                      length(bad_cells), first$value, first$column, first$row, first$type),
              list(cells = utils::head(bad_cells, 50)))
  }
  fmt <- paste0("table-", if (table_ext(spec$path) %in% c("xlsx", "xls", "xlsm")) "xlsx" else "csv")
  cell_text <- function(v) if (is.na(v)) "" else tidy_text(canonical_text(charToRaw(enc2utf8(v))) %||% v)

  res <- write_tx(function(ctx) {
    created <- 0L
    updated <- 0L
    new_sources <- character()
    var_guids <- character()
    for (k in seq_along(var_cols)) {
      i <- match(var_cols[k], existing_vars$name)
      if (!is.na(i)) { var_guids[k] <- existing_vars$guid[i]; next }
      g <- new_guid()
      DBI::dbExecute(ctx$con, "INSERT INTO variable (guid, name, type, description, created_by, created_at, modified_by, modified_at)
                               VALUES (?, ?, ?, NULL, ?, ?, ?, ?)",
                     params = list(g, var_cols[k], var_types[k], ctx$user, ctx$now, ctx$user, ctx$now))
      log_change(ctx, "variable", g, "import", after = list(name = var_cols[k], type = var_types[k]))
      var_guids[k] <- g
    }
    for (j in seq_along(rows)) {
      i <- rows[j]
      id <- ids[i]
      cg <- imp_case_by_name(ctx$con, id)
      if (is.null(cg)) { cg <- imp_case_create(ctx, id); created <- created + 1L }
      else { imp_touch_case(ctx, cg); updated <- updated + 1L }
      # Fuentes del caso.
      pieces <- list()
      if (naming == "per_cell") {
        for (col in text_cols) {
          txt <- cell_text(df[[col]][i])
          if (nzchar(txt)) pieces[[length(pieces) + 1]] <- list(name = sprintf("%s \u2013 %s", id, col), text = txt)
        }
      } else {
        parts <- character()
        for (col in text_cols) {
          txt <- cell_text(df[[col]][i])
          if (nzchar(txt)) parts <- c(parts, paste0(col, "\n", txt))
        }
        if (length(parts)) pieces[[1]] <- list(name = id, text = paste(parts, collapse = "\n\n"))
      }
      for (pc in pieces) {
        # Reimportar la misma planilla no duplica fuentes: si el caso ya tiene
        # una fuente con ese nombre y el mismo texto, se deja como está.
        same <- DBI::dbGetQuery(ctx$con,
          "SELECT s.guid FROM source s JOIN case_member m ON m.target_type = 'source' AND m.target_guid = s.guid
           WHERE m.case_guid = ? AND s.name = ? AND s.sha256 = ? AND s.deleted_at IS NULL",
          params = list(cg, pc$name, text_sha256(pc$text)))
        if (nrow(same)) next
        sg <- imp_insert_source(ctx, pc$name, pc$text, fmt, charToRaw(enc2utf8(pc$text)))
        imp_case_add_source(ctx, cg, sg)
        new_sources <- c(new_sources, sg)
      }
      for (k in seq_along(var_cols)) {
        val <- converted[[var_cols[k]]][j]
        if (is.na(val)) next
        old <- DBI::dbGetQuery(ctx$con, "SELECT value FROM variable_value WHERE variable_guid = ? AND target_type = 'case' AND target_guid = ?",
                               params = list(var_guids[k], cg))
        if (nrow(old) && identical(old$value[1], val)) next
        DBI::dbExecute(ctx$con, "INSERT OR REPLACE INTO variable_value (variable_guid, target_type, target_guid, value) VALUES (?, 'case', ?, ?)",
                       params = list(var_guids[k], cg, val))
        log_change(ctx, "variable_value", cg, if (nrow(old)) "update" else "create",
                   before = if (nrow(old)) list(variable_guid = var_guids[k], value = old$value[1]) else NULL,
                   after = list(variable_guid = var_guids[k], value = val))
      }
    }
    list(created = created, updated = updated, sources = new_sources, variables = var_guids)
  }, p)
  src <- source_summaries(con, res$sources)
  list(cases_created = res$created, cases_updated = res$updated, sources = src,
       variables = as.list(unname(res$variables)), skipped_rows = skipped)
}

# Resumen de fuentes (SourceSummary) con formato original y casos.
source_summaries <- function(con, guids) {
  if (!length(guids)) return(list())
  all <- qda_sources()
  extra <- DBI::dbGetQuery(con, sprintf("SELECT guid, original_format, kind FROM source WHERE guid IN (%s)", qmarks(length(guids))),
                           params = as.list(guids))
  mem <- DBI::dbGetQuery(con, sprintf("SELECT m.target_guid, m.case_guid FROM case_member m JOIN \"case\" c ON c.guid = m.case_guid
                                       WHERE m.target_type = 'source' AND c.deleted_at IS NULL AND m.target_guid IN (%s)
                                       ORDER BY m.case_guid", qmarks(length(guids))), params = as.list(guids))
  lapply(guids, function(g) {
    i <- match(g, all$guid)
    out <- list(guid = g, name = all$name[i], n_codepoints = all$n_codepoints[i], n_codings = all$n_codings[i],
                modified_at = all$modified_at[i], kind = extra$kind[match(g, extra$guid)],
                original_format = extra$original_format[match(g, extra$guid)])
    cs <- mem$case_guid[mem$target_guid == g]
    if (length(cs)) out$case_guids <- as.list(cs)
    out
  })
}

# Libro de códigos REFI-QDA (.qdc) -------------------------------------------

qdc_ns <- "urn:QDA-XML:codebook:1.0"

xml_escape <- function(x) {
  x <- gsub("&", "&amp;", x, fixed = TRUE)
  x <- gsub("<", "&lt;", x, fixed = TRUE)
  x <- gsub(">", "&gt;", x, fixed = TRUE)
  x <- gsub("\"", "&quot;", x, fixed = TRUE)
  gsub("\n", "&#10;", x, fixed = TRUE)
}

xml_text_escape <- function(x) {
  x <- gsub("&", "&amp;", x, fixed = TRUE)
  x <- gsub("<", "&lt;", x, fixed = TRUE)
  gsub(">", "&gt;", x, fixed = TRUE)
}

#' Exportar el libro de códigos a REFI-QDA
#'
#' Escribe un archivo `.qdc` (estándar REFI-QDA Codebook 1.0) con la
#' jerarquía, los colores y las descripciones de los códigos vigentes. Los
#' códigos candidatos (sugerencias sin aceptar) no se exportan.
#'
#' @param path Ruta del archivo; si existe, se reemplaza.
#' @return La ruta normalizada del archivo (invisible).
#' @export
qda_codebook_export <- function(path) {
  p <- current_project()
  check_string(path, "path")
  if (!dir.exists(dirname(path)))
    qda_abort("E_NOT_FOUND", sprintf("No existe la carpeta '%s'", dirname(path)), list(path = path))
  df <- codes_df(p$con)
  lines <- c("<?xml version=\"1.0\" encoding=\"utf-8\"?>",
             sprintf("<CodeBook xmlns=\"%s\" origin=\"codifica %s\">", qdc_ns, pkg_version()),
             "  <Codes>")
  emit <- function(parent, depth) {
    idx <- which(if (is.null(parent)) is.na(df$parent_guid) else (!is.na(df$parent_guid) & df$parent_guid == parent))
    idx <- idx[df$status[idx] == "active"]
    idx <- idx[order(df$position[idx], df$name[idx])]
    out <- character()
    pad <- strrep("  ", depth)
    for (i in idx) {
      attrs <- sprintf("guid=\"%s\" name=\"%s\" isCodable=\"%s\"", df$guid[i], xml_escape(df$name[i]),
                       if (df$is_codable[i]) "true" else "false")
      if (!is.na(df$color[i])) attrs <- paste0(attrs, sprintf(" color=\"%s\"", toupper(df$color[i])))
      inner <- character()
      if (!is.na(df$description[i]) && nzchar(df$description[i]))
        inner <- sprintf("%s  <Description>%s</Description>", pad, xml_text_escape(df$description[i]))
      inner <- c(inner, emit(df$guid[i], depth + 1L))
      if (length(inner)) out <- c(out, sprintf("%s<Code %s>", pad, attrs), inner, sprintf("%s</Code>", pad))
      else out <- c(out, sprintf("%s<Code %s/>", pad, attrs))
    }
    out
  }
  lines <- c(lines, emit(NULL, 2L), "  </Codes>", "</CodeBook>")
  con_out <- file(path, open = "wb")
  writeBin(charToRaw(paste0(paste(enc2utf8(lines), collapse = "\n"), "\n")), con_out)
  close(con_out)
  invisible(normalizePath(path, winslash = "/"))
}

#' Importar un libro de códigos REFI-QDA
#'
#' Lee un archivo `.qdc` (o el libro de códigos de un `.qde`/`project.qde`).
#' Un código con el mismo GUID que uno vigente lo actualiza (nombre,
#' descripción, color, si es codificable y su padre); uno sin GUID conocido
#' pero con el mismo nombre en el mismo nivel reutiliza ese código; el resto
#' se crea. Los conjuntos (`Sets`) se ignoran con un aviso.
#'
#' @param path Ruta del archivo.
#' @return Lista con `codes` (los códigos creados o actualizados) y
#'   `warnings`.
#' @export
qda_codebook_import <- function(path) {
  p <- current_project()
  con <- p$con
  check_file(path)
  if (!has_pkg("xml2"))
    missing_dependency("el paquete xml2", "REFI-QDA (.qdc)", "Inst\u00e1lelo con install.packages(\"xml2\").")
  doc <- tryCatch(xml2::read_xml(path), error = function(e)
    qda_abort("E_UNSUPPORTED_FORMAT", sprintf("'%s' no es un XML v\u00e1lido: %s", basename(path), conditionMessage(e)),
              list(path = path)))
  xml2::xml_ns_strip(doc)
  root <- xml2::xml_name(doc)
  if (!root %in% c("CodeBook", "Project"))
    qda_abort("E_UNSUPPORTED_FORMAT", sprintf("'%s' no es un libro de c\u00f3digos REFI-QDA", basename(path)), list(path = path))
  codes_node <- xml2::xml_find_first(doc, if (root == "CodeBook") "/CodeBook/Codes" else "/Project/CodeBook/Codes")
  warnings <- character()
  # Se aplana el árbol del archivo, de arriba abajo.
  items <- list()
  walk <- function(node, parent_key) {
    kids <- xml2::xml_find_all(node, "./Code")
    for (k in seq_along(kids)) {
      n <- kids[[k]]
      key <- length(items) + 1L
      g <- tolower(xml2::xml_attr(n, "guid") %||% "")
      if (is.na(g) || !is_guid(g)) {
        if (!is.na(g) && nzchar(g)) warnings <<- c(warnings, sprintf("GUID no v\u00e1lido '%s'; se asign\u00f3 uno nuevo", g))
        g <- NA_character_
      }
      nm <- xml2::xml_attr(n, "name")
      if (is.na(nm) || !nzchar(trimws(nm))) {
        warnings <<- c(warnings, "Se omiti\u00f3 un c\u00f3digo sin nombre (y sus subc\u00f3digos)")
        next
      }
      col <- xml2::xml_attr(n, "color")
      if (!is.na(col) && !grepl("^#[0-9a-fA-F]{6}$", col)) {
        warnings <<- c(warnings, sprintf("Color no v\u00e1lido '%s' en '%s'; se dej\u00f3 sin color", col, nm))
        col <- NA_character_
      }
      if (!is.na(col)) col <- toupper(col)
      codable <- xml2::xml_attr(n, "isCodable")
      codable <- if (is.na(codable)) TRUE else tolower(codable) %in% c("true", "1")
      d <- xml2::xml_find_first(n, "./Description")
      desc <- if (inherits(d, "xml_missing")) NA_character_ else xml2::xml_text(d)
      items[[key]] <<- list(guid = g, name = enc2utf8(nm), color = col, is_codable = codable,
                            description = if (!is.na(desc)) enc2utf8(desc) else NA_character_,
                            parent_key = parent_key, position = k - 1L)
      walk(n, key)
    }
  }
  if (!inherits(codes_node, "xml_missing")) walk(codes_node, NA_integer_)
  if (!length(items))
    qda_abort("E_EMPTY_IMPORT", sprintf("'%s' no tiene c\u00f3digos", basename(path)), list(path = path))
  n_sets <- length(xml2::xml_find_all(doc, "//Sets/Set"))
  if (n_sets) warnings <- c(warnings, sprintf("Se ignoraron %d conjuntos de c\u00f3digos (Sets); llegan con REFI-QDA completo en la etapa B", n_sets))
  # GUID repetidos dentro del archivo.
  gs <- vapply(items, function(it) it$guid, "")
  dup <- which(!is.na(gs) & duplicated(gs))
  for (d in dup) { items[[d]]$guid <- NA_character_; warnings <- c(warnings, sprintf("GUID repetido en '%s'; se asign\u00f3 uno nuevo", items[[d]]$name)) }

  touched <- write_tx(function(ctx) {
    resolved <- character(length(items))
    out <- character()
    for (k in seq_along(items)) {
      it <- items[[k]]
      parent <- if (is.na(it$parent_key)) NULL else resolved[it$parent_key]
      old <- if (!is.na(it$guid)) get_row(ctx$con, "code", it$guid) else NULL
      if (!is.null(old) && !is.null(old$deleted_at))
        qda_abort("E_CONFLICT", sprintf("El c\u00f3digo '%s' del archivo tiene el GUID de un c\u00f3digo borrado", it$name),
                  list(guid = it$guid))
      if (is.null(old)) {
        same <- DBI::dbGetQuery(ctx$con, "SELECT guid FROM code WHERE deleted_at IS NULL AND name = ? AND ifnull(parent_guid, '') = ?",
                                params = list(it$name, parent %||% ""))
        if (nrow(same)) {
          old <- get_row(ctx$con, "code", same$guid[1])
          if (!is.na(it$guid)) warnings <<- c(warnings, sprintf("'%s' ya exist\u00eda con otro GUID; se actualiz\u00f3 el existente", it$name))
        }
      }
      if (is.null(old)) {
        g <- if (is.na(it$guid)) new_guid() else it$guid
        pos <- length(siblings(ctx$con, parent))
        DBI::dbExecute(ctx$con,
          "INSERT INTO code (guid, name, description, color, is_codable, parent_guid, position, status,
                             created_by, created_at, modified_by, modified_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)",
          params = list(g, it$name, it$description, it$color, as.integer(it$is_codable), parent %||% NA_character_,
                        pos, ctx$user, ctx$now, ctx$user, ctx$now))
        log_change(ctx, "code", g, "import", after = get_row(ctx$con, "code", g))
      } else {
        g <- old$guid
        if (!is.null(parent) && (parent == g || parent %in% descendants(ctx$con, g)))
          qda_abort("E_CONFLICT", sprintf("Mover '%s' bajo su nuevo padre crear\u00eda un ciclo", it$name), list(guid = g))
        clash <- DBI::dbGetQuery(ctx$con, "SELECT guid FROM code WHERE deleted_at IS NULL AND name = ? AND ifnull(parent_guid, '') = ? AND guid <> ?",
                                 params = list(it$name, parent %||% "", g))
        if (nrow(clash))
          qda_abort("E_CONFLICT", sprintf("Ya existe un c\u00f3digo llamado '%s' en ese nivel", it$name),
                    list(name = it$name, existing_guid = clash$guid[1]))
        same_parent <- identical(old$parent_guid, parent)
        changed <- !identical(old$name, it$name) || !identical(old$description %||% NA_character_, it$description) ||
          !identical(old$color %||% NA_character_, it$color) || !identical(as.integer(old$is_codable), as.integer(it$is_codable)) ||
          !same_parent || !identical(old$status, "active")
        if (changed) {
          pos <- if (same_parent) old$position else length(siblings(ctx$con, parent, except = g))
          DBI::dbExecute(ctx$con,
            "UPDATE code SET name = ?, description = ?, color = ?, is_codable = ?, parent_guid = ?, position = ?,
                             status = 'active', modified_by = ?, modified_at = ? WHERE guid = ?",
            params = list(it$name, it$description, it$color, as.integer(it$is_codable), parent %||% NA_character_,
                          pos, ctx$user, ctx$now, g))
          if (!same_parent) renumber_siblings(ctx, old$parent_guid, siblings(ctx$con, old$parent_guid))
          log_change(ctx, "code", g, "import", before = old, after = get_row(ctx$con, "code", g))
        }
      }
      resolved[k] <- g
      out <- c(out, g)
    }
    unique(out)
  }, p)
  df <- codes_df(con)
  codes <- lapply(touched, function(g) { o <- code_obj(df, match(g, df$guid)); o$children <- NULL; o })
  list(codes = codes, warnings = as.list(unique(warnings)))
}

# Métodos RPC de este archivo. qda_dispatch() busca en todas las listas
# rpc_handlers* del paquete.
rpc_handlers_importacion <- list(
  "source.importPreview" = function(a) list(preview = qda_import_preview(a$path, a$format %||% "auto")),
  "table.preview" = function(a) list(preview = qda_table_preview(a$path, a$sheet)),
  "table.import" = function(a) list(report = qda_import_table(a$spec)),
  "codebook.importQdc" = function(a) qda_codebook_import(a$path),
  "codebook.exportQdc" = function(a) list(path = qda_codebook_export(a$path))
)
