# Respaldos del proyecto.
#
# Un respaldo es una copia consistente del archivo hecha con VACUUM INTO: sirve
# aunque el proyecto esté abierto en la extensión y en la consola a la vez, y
# se abre como cualquier proyecto. Al abrir un proyecto se hace uno automático
# si el último tiene más de un día, y se conservan los más recientes.

backup_dir <- function(path) {
  file.path(dirname(path), paste0(tools::file_path_sans_ext(basename(path)), "-respaldos"))
}

backup_files <- function(path) {
  dir <- backup_dir(path)
  base <- tools::file_path_sans_ext(basename(path))
  f <- list.files(dir, pattern = paste0("^", gsub("([.\\\\|()\\[{^$*+?])", "\\\\\\1", base),
                                        "-[0-9]{8}-[0-9]{6}(-[0-9]+)?\\.qda$"), full.names = TRUE)
  sort(f)
}

# Nombre libre en la carpeta de respaldos: <proyecto>-AAAAMMDD-HHMMSS.qda, con
# -1, -2... si ya hay uno de ese mismo segundo.
backup_dest <- function(path) {
  dir <- backup_dir(path)
  dir.create(dir, showWarnings = FALSE, recursive = TRUE)
  base <- file.path(dir, paste0(tools::file_path_sans_ext(basename(path)), "-", format(Sys.time(), "%Y%m%d-%H%M%S")))
  dest <- paste0(base, ".qda")
  k <- 1L
  while (file.exists(dest)) { dest <- sprintf("%s-%d.qda", base, k); k <- k + 1L }
  dest
}

backup_into <- function(con, dest) {
  DBI::dbExecute(con, sprintf("VACUUM INTO '%s'", gsub("'", "''", dest)))
  # Comprobación rápida de que la copia se puede abrir y está sana.
  chk <- DBI::dbConnect(RSQLite::SQLite(), dest, flags = RSQLite::SQLITE_RO)
  on.exit(DBI::dbDisconnect(chk))
  ok <- DBI::dbGetQuery(chk, "PRAGMA quick_check")[[1]]
  if (!identical(ok, "ok")) {
    unlink(dest)
    qda_abort("E_INTERNAL", "El respaldo qued\u00f3 da\u00f1ado y se borr\u00f3; el proyecto no cambi\u00f3")
  }
  invisible(dest)
}

#' Respaldar el proyecto abierto
#'
#' Escribe una copia completa y consistente del proyecto, aunque esté abierto
#' en otra sesión. La copia es un proyecto normal: para recuperar, se abre con
#' [qda_open()] o desde la extensión.
#'
#' @param path Archivo de destino. Por omisión, `<proyecto>-respaldos/<proyecto>-AAAAMMDD-HHMMSS.qda`
#'   junto al archivo del proyecto. No debe existir.
#' @return La ruta del respaldo (invisible).
#' @examples
#' f <- tempfile(fileext = ".qda")
#' qda_example(f)
#' r <- qda_backup()
#' qda_backups()
#' qda_close()
#' @export
qda_backup <- function(path = NULL) {
  p <- current_project()
  if (is.null(path)) {
    path <- backup_dest(p$path)
  } else {
    check_string(path, "path")
    if (file.exists(path)) qda_abort("E_CONFLICT", sprintf("Ya existe un archivo en '%s'", path), list(path = path))
    if (!dir.exists(dirname(path))) qda_abort("E_NOT_FOUND", sprintf("No existe la carpeta '%s'", dirname(path)))
  }
  backup_into(p$con, path)
  invisible(normalizePath(path, winslash = "/"))
}

#' Respaldos del proyecto abierto
#'
#' @return `data.frame` con `path`, `created_at` (fecha del archivo) y
#'   `size_mb`, del más reciente al más antiguo. Solo lista los respaldos de
#'   la carpeta por omisión de [qda_backup()].
#' @export
qda_backups <- function() {
  p <- current_project()
  f <- rev(backup_files(p$path))
  info <- file.info(f)
  data.frame(path = normalizePath(f, winslash = "/"), created_at = info$mtime,
             size_mb = round(info$size / 2^20, 2), stringsAsFactors = FALSE, row.names = NULL)
}

# Respaldo automático al abrir: uno por día como máximo, se guardan los
# últimos getOption("codifica.respaldos", 5). Con 0 no se respalda. Un fallo
# (carpeta sin permiso, disco lleno) avisa pero no impide abrir.
auto_backup <- function(con, path) {
  keep <- getOption("codifica.respaldos", 5L)
  if (!is.numeric(keep) || length(keep) != 1 || is.na(keep) || keep < 1) return(invisible(NULL))
  hours <- getOption("codifica.respaldo_horas", 24)
  prev <- backup_files(path)
  if (length(prev)) {
    age <- difftime(Sys.time(), max(file.info(prev)$mtime), units = "hours")
    if (as.numeric(age) < hours) return(invisible(NULL))
  }
  res <- tryCatch(backup_into(con, backup_dest(path)), error = function(e) {
    warning(sprintf("No se pudo hacer el respaldo autom\u00e1tico: %s", conditionMessage(e)), call. = FALSE)
    NULL
  })
  all <- backup_files(path)
  all <- all[order(file.info(all)$mtime, all)]
  if (length(all) > keep) unlink(all[seq_len(length(all) - keep)])
  invisible(res)
}

rpc_handlers_respaldo <- list(
  "project.backup" = function(a) {
    out <- qda_backup(a$path)
    list(path = a$path %||% out, bytes = as.integer(file.size(out)))
  }
)
