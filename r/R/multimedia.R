# Multimedia (etapa B, migración 002): fuentes de imagen, audio y video,
# regiones de imagen, intervalos de tiempo y transcripción sincronizada.
#
# Los archivos viven en la carpeta <proyecto>.qda-media/ junto al archivo de
# proyecto (estudio.qda -> estudio.qda-media/), con nombre <guid>.<ext>. El
# archivo de proyecto guarda la ruta relativa, el sha256 y el tamaño.
#
# Una fuente de audio o video lleva su transcripción como texto de la fuente
# (plain_text), y los puntos de sincronización (sync_point) enlazan posiciones
# de ese texto con milisegundos del medio. Así, codificar la transcripción es
# codificar texto como siempre, y un intervalo de tiempo se puede leer como el
# trozo de transcripción que cubre.

media_types <- data.frame(
  ext = c("png", "jpg", "jpeg", "gif", "webp", "bmp",
          "mp3", "wav", "ogg", "oga", "opus", "flac", "m4a", "aac", "weba",
          "mp4", "m4v", "webm", "ogv", "mov"),
  kind = c(rep("image", 6), rep("audio", 9), rep("video", 5)),
  mime = c("image/png", "image/jpeg", "image/jpeg", "image/gif", "image/webp", "image/bmp",
           "audio/mpeg", "audio/wav", "audio/ogg", "audio/ogg", "audio/ogg", "audio/flac", "audio/mp4", "audio/aac",
           "audio/webm", "video/mp4", "video/mp4", "video/webm", "video/ogg", "video/quicktime"),
  stringsAsFactors = FALSE
)

# Formatos que Positron (Electron sin códecs con patente) no reproduce: se
# convierten a WebM u Ogg al importar si hay con qué.
media_convert_to <- c(mp4 = "webm", m4v = "webm", mov = "webm", m4a = "ogg", aac = "ogg")

# Extensiones de medio conocidas que no se admiten, con el motivo.
media_unsupported <- c(
  tif = "Positron no muestra TIFF; gu\u00e1rdela como PNG o JPEG",
  tiff = "Positron no muestra TIFF; gu\u00e1rdela como PNG o JPEG",
  heic = "Positron no muestra HEIC; gu\u00e1rdela como JPEG",
  svg = "las im\u00e1genes SVG a\u00fan no se admiten; gu\u00e1rdela como PNG",
  avi = "convierta el video a MP4 o WebM", wmv = "convierta el video a MP4 o WebM",
  mkv = "convierta el video a MP4 o WebM", wma = "convierta el audio a MP3, WAV u Ogg"
)

# Formatos de texto que sirven de transcripción al importar junto a un medio.
transcript_formats <- c("srt", "vtt", "txt", "md", "docx", "odt", "rtf", "html", "pdf")

media_kind_of <- function(path) {
  ext <- tolower(tools::file_ext(path))
  i <- match(ext, media_types$ext)
  if (is.na(i)) NA_character_ else media_types$kind[i]
}

media_mime_of <- function(ext) media_types$mime[match(tolower(ext), media_types$ext)]

#' Carpeta de medios de un proyecto
#'
#' Los archivos de imagen, audio y video importados se guardan junto al
#' archivo de proyecto, en una carpeta con su mismo nombre terminada en
#' `.qda-media` (para `estudio.qda`, `estudio.qda-media`). Para llevar el
#' proyecto a otro equipo hay que copiar las dos cosas.
#'
#' @param path Ruta del archivo de proyecto; por omisión, el abierto.
#' @return La ruta de la carpeta (puede no existir aún).
#' @export
qda_media_dir <- function(path = NULL) {
  path <- path %||% current_project()$path
  base <- sub("\\.qda$", "", path, ignore.case = TRUE)
  paste0(base, ".qda-media")
}

file_sha256 <- function(path) {
  con <- file(path, open = "rb")
  on.exit(close(con))
  as.character(unclass(as.character(openssl::sha256(con))))
}

# Dimensiones de imagen ------------------------------------------------------

be_int <- function(b) sum(as.numeric(as.integer(b)) * 256^(rev(seq_along(b)) - 1))
le_int <- function(b) sum(as.numeric(as.integer(b)) * 256^(seq_along(b) - 1))

# Ancho y alto en píxeles leídos de la cabecera; NULL si no se reconoce.
image_size <- function(path) {
  n <- file.info(path)$size
  b <- readBin(path, "raw", min(n, 262144))
  if (length(b) < 24) return(NULL)
  sig <- function(x, at = 1L) length(b) >= at + length(x) - 1L && identical(b[at:(at + length(x) - 1L)], as.raw(x))
  if (sig(c(0x89, 0x50, 0x4e, 0x47)))
    return(c(be_int(b[17:20]), be_int(b[21:24])))
  if (sig(c(0x47, 0x49, 0x46)))
    return(c(le_int(b[7:8]), le_int(b[9:10])))
  if (sig(c(0x42, 0x4d)))
    return(c(abs(le_int(b[19:22])), abs(le_int(b[23:26]) - if (le_int(b[23:26]) >= 2^31) 2^32 else 0)))
  if (sig(c(0x52, 0x49, 0x46, 0x46)) && sig(c(0x57, 0x45, 0x42, 0x50), 9L)) {
    chunk <- rawToChar(b[13:16])
    if (chunk == "VP8X") return(c(le_int(b[25:27]) + 1, le_int(b[28:30]) + 1))
    if (chunk == "VP8L") {
      v <- le_int(b[22:25])
      return(c(v %% 16384 + 1, (v %/% 16384) %% 16384 + 1))
    }
    if (chunk == "VP8 ") return(c(le_int(b[27:28]) %% 16384, le_int(b[29:30]) %% 16384))
    return(NULL)
  }
  if (sig(c(0xff, 0xd8))) {
    i <- 3L
    while (i + 8L <= length(b)) {
      if (b[i] != as.raw(0xff)) { i <- i + 1L; next }
      m <- as.integer(b[i + 1L])
      if (m == 0xff) { i <- i + 1L; next }
      if (m %in% c(0xd8, 0x01) || (m >= 0xd0 && m <= 0xd7)) { i <- i + 2L; next }
      len <- be_int(b[(i + 2L):(i + 3L)])
      if (m >= 0xc0 && m <= 0xcf && !m %in% c(0xc4, 0xc8, 0xcc))
        return(c(be_int(b[(i + 7L):(i + 8L)]), be_int(b[(i + 5L):(i + 6L)])))
      i <- i + 2L + len
    }
  }
  NULL
}

# Duración y tamaño de audio y video -----------------------------------------

find_ffmpeg <- function(tool = "ffmpeg") {
  opt <- getOption(paste0("codifica.", tool))
  if (!is.null(opt)) return(if (nzchar(opt) && file.exists(opt)) opt else NULL)
  p <- Sys.which(tool)
  if (nzchar(p)) unname(p) else NULL
}

# Lista con duration_ms, width y height (cualquiera puede faltar).
av_info <- function(path) {
  if (has_pkg("av")) {
    i <- tryCatch(av::av_media_info(path), error = function(e) NULL)
    if (!is.null(i)) {
      out <- list()
      if (is.numeric(i$duration) && is.finite(i$duration) && i$duration > 0) out$duration_ms <- as.integer(round(i$duration * 1000))
      if (is.data.frame(i$video) && nrow(i$video)) { out$width <- as.integer(i$video$width[1]); out$height <- as.integer(i$video$height[1]) }
      return(out)
    }
  }
  probe <- find_ffmpeg("ffprobe")
  if (!is.null(probe)) {
    out <- tryCatch(suppressWarnings(system2(probe, c("-v", "error", "-show_entries", "format=duration:stream=width,height",
                                                      "-of", "default=noprint_wrappers=1", shQuote(path)),
                                             stdout = TRUE, stderr = FALSE)), error = function(e) character())
    kv <- strsplit(out[grepl("=", out)], "=", fixed = TRUE)
    get <- function(k) { v <- suppressWarnings(as.numeric(vapply(kv[vapply(kv, `[`, "", 1) == k], `[`, "", 2))); v[is.finite(v)][1] }
    res <- list()
    d <- get("duration"); if (!is.na(d) && d > 0) res$duration_ms <- as.integer(round(d * 1000))
    w <- get("width"); h <- get("height")
    if (!is.na(w) && !is.na(h) && w > 0) { res$width <- as.integer(w); res$height <- as.integer(h) }
    return(res)
  }
  if (tolower(tools::file_ext(path)) == "wav") return(wav_info(path))
  list()
}

wav_info <- function(path) {
  b <- readBin(path, "raw", min(file.info(path)$size, 65536))
  if (length(b) < 44 || rawToChar(b[1:4]) != "RIFF" || rawToChar(b[9:12]) != "WAVE") return(list())
  i <- 13L; byte_rate <- NA; data_len <- NA
  while (i + 8L <= length(b)) {
    id <- rawToChar(b[i:(i + 3L)]); len <- le_int(b[(i + 4L):(i + 7L)])
    if (id == "fmt ") byte_rate <- le_int(b[(i + 16L):(i + 19L)])
    if (id == "data") { data_len <- min(len, file.info(path)$size - i - 7L); break }
    i <- i + 8L + len + len %% 2
  }
  if (is.na(byte_rate) || is.na(data_len) || byte_rate <= 0) return(list())
  list(duration_ms = as.integer(round(data_len / byte_rate * 1000)))
}

# Convierte a un formato que Positron reproduce. Devuelve la ruta nueva o NULL
# si no hay con qué convertir.
convert_media <- function(path, to) {
  out <- tempfile(fileext = paste0(".", to))
  if (has_pkg("av")) {
    ok <- tryCatch({
      av::av_log_level(16)
      if (to == "webm") {
        av::av_encode_video(path, output = out, codec = "libvpx-vp9", audio = path, verbose = FALSE)
      } else {
        av::av_audio_convert(path, output = out, verbose = FALSE)
      }
      file.exists(out) && file.info(out)$size > 0
    }, error = function(e) FALSE)
    if (ok) return(out)
  }
  ff <- find_ffmpeg("ffmpeg")
  if (!is.null(ff)) {
    args <- if (to == "webm") c("-c:v", "libvpx-vp9", "-deadline", "realtime", "-cpu-used", "8", "-b:v", "0", "-crf", "36",
                                "-c:a", "libopus")
            else c("-vn", "-c:a", "libvorbis", "-q:a", "4")
    st <- tryCatch(suppressWarnings(system2(ff, c("-y", "-loglevel", "error", "-i", shQuote(path), args, shQuote(out)),
                                            stdout = FALSE, stderr = FALSE)), error = function(e) 1L)
    if (identical(as.integer(st), 0L) && file.exists(out) && file.info(out)$size > 0) return(out)
  }
  NULL
}

# Subtítulos con tiempos -------------------------------------------------------

parse_timestamp_ms <- function(x) {
  x <- trimws(sub(",", ".", x, fixed = TRUE))
  parts <- strsplit(x, ":", fixed = TRUE)[[1]]
  secs <- as.numeric(parts[length(parts)])
  mins <- as.numeric(parts[length(parts) - 1L])
  hrs <- if (length(parts) == 3L) as.numeric(parts[1]) else 0
  as.integer(round((hrs * 3600 + mins * 60 + secs) * 1000))
}

# Intervenciones de un SRT o VTT: data.frame(start_ms, end_ms, text). Mismo
# tratamiento del texto que convert_subtitles().
subtitle_cues <- function(path, fmt) {
  txt <- read_utf8_or_stop(path)
  blocks <- strsplit(txt, "\n[ \t]*\n+", perl = TRUE)[[1]]
  time_re <- "^\\s*((?:\\d+:)?\\d{1,2}:\\d{2}[.,]\\d{1,3})\\s*-->\\s*((?:\\d+:)?\\d{1,2}:\\d{2}[.,]\\d{1,3})"
  out <- data.frame(start_ms = integer(), end_ms = integer(), text = character(), stringsAsFactors = FALSE)
  for (b in blocks) {
    lines <- strsplit(b, "\n", fixed = TRUE)[[1]]
    lines <- lines[nzchar(trimws(lines))]
    if (!length(lines)) next
    if (fmt == "vtt" && grepl("^(WEBVTT|NOTE|STYLE|REGION)\\b", lines[1])) next
    k <- grep(time_re, lines, perl = TRUE)
    if (!length(k)) next
    m <- regmatches(lines[k[1]], regexec(time_re, lines[k[1]], perl = TRUE))[[1]]
    body <- lines[-seq_len(k[1])]
    if (!length(body)) next
    body <- subtitle_body(body)
    if (nzchar(body))
      out[nrow(out) + 1L, ] <- list(parse_timestamp_ms(m[2]), parse_timestamp_ms(m[3]), body)
  }
  out
}

subtitle_body <- function(body) {
  body <- paste(trimws(body), collapse = " ")
  body <- gsub("<v(?:\\.[^ >]*)?\\s+([^>]+)>", "\\1: ", body, perl = TRUE)
  body <- gsub("<[^>]*>", "", body, perl = TRUE)
  body <- gsub("\\{\\\\[^}]*\\}", "", body, perl = TRUE)
  body <- gsub("&amp;", "&", gsub("&lt;", "<", gsub("&gt;", ">", gsub("&nbsp;", " ", body, fixed = TRUE),
               fixed = TRUE), fixed = TRUE), fixed = TRUE)
  gsub("[ \t]+", " ", trimws(body))
}

# Transcripción con tiempos: el texto (una intervención por párrafo, como al
# importar subtítulos) y los puntos de sincronización (inicio de cada
# intervención y, al final del texto, el fin de la última).
timed_transcript <- function(path, fmt) {
  cues <- subtitle_cues(path, fmt)
  cues$text <- vapply(cues$text, tidy_text, "", USE.NAMES = FALSE)
  cues <- cues[nzchar(cues$text), , drop = FALSE]
  cues <- cues[order(cues$start_ms, seq_len(nrow(cues))), , drop = FALSE]
  if (!nrow(cues)) return(list(text = "", points = data.frame(position = integer(), ms = integer())))
  text <- paste(cues$text, collapse = "\n\n")
  len <- nchar(cues$text, type = "chars")
  pos <- c(0L, cumsum(len + 2L))[seq_len(nrow(cues))]
  points <- data.frame(position = as.integer(pos), ms = cues$start_ms)
  last <- nchar(text, type = "chars")
  end_ms <- max(cues$end_ms)
  if (end_ms > points$ms[nrow(points)]) points[nrow(points) + 1L, ] <- list(last, end_ms)
  # Un mismo instante en dos posiciones se deja solo en la primera.
  points <- points[!duplicated(points$position), , drop = FALSE]
  list(text = text, points = points)
}

# Puntos de sincronización -----------------------------------------------------

sync_df <- function(con, source_guid) {
  df <- DBI::dbGetQuery(con, "SELECT position, ms FROM sync_point WHERE source_guid = ? ORDER BY position",
                        params = list(source_guid))
  data.frame(position = as.integer(df$position), ms = as.integer(df$ms))
}

# Tramo de transcripción [start, end) que cubre el intervalo [s, e) del medio.
# Cada punto abre un trozo de texto que dura hasta el punto siguiente.
time_to_text <- function(points, n, s, e) {
  if (!nrow(points) || n == 0) return(c(0L, 0L))
  pos <- c(points$position, n)
  ms <- points$ms
  ends <- c(ms[-1], Inf)
  hit <- which(ends > s & ms < e & pos[-1] > pos[-length(pos)])
  if (!length(hit)) return(c(0L, 0L))
  c(as.integer(pos[min(hit)]), as.integer(pos[max(hit) + 1L]))
}

check_sync_points <- function(points, n, duration_ms = NA) {
  if (is.data.frame(points)) points <- lapply(seq_len(nrow(points)), function(i) as.list(points[i, , drop = FALSE]))
  if (!is.list(points)) qda_abort("E_VALIDATION", "'points' debe ser una lista de {position, ms}", list(param = "points"))
  pos <- integer(); ms <- integer()
  for (k in seq_along(points)) {
    pt <- points[[k]]
    if (!is.list(pt) || is.null(pt$position) || is.null(pt$ms))
      qda_abort("E_VALIDATION", sprintf("El punto %d debe tener position y ms", k), list(param = "points"))
    pos <- c(pos, check_position(pt$position, "position"))
    ms <- c(ms, check_position(pt$ms, "ms"))
  }
  if (any(pos > n))
    qda_abort("E_INVALID_RANGE", sprintf("Hay puntos fuera del texto de la transcripci\u00f3n (%d puntos de c\u00f3digo)", n),
              list(n_codepoints = n))
  if (!is.na(duration_ms) && any(ms > duration_ms))
    qda_abort("E_INVALID_RANGE", sprintf("Hay puntos despu\u00e9s del final del medio (%d ms)", duration_ms),
              list(duration_ms = duration_ms))
  if (anyDuplicated(pos)) qda_abort("E_VALIDATION", "Dos puntos no pueden estar en la misma posici\u00f3n", list(param = "points"))
  o <- order(pos)
  pos <- pos[o]; ms <- ms[o]
  if (any(diff(ms) < 0))
    qda_abort("E_VALIDATION", "Los tiempos deben avanzar con el texto: un punto posterior en el texto no puede tener un tiempo anterior",
              list(param = "points"))
  data.frame(position = pos, ms = ms)
}

#' Puntos de sincronización de una transcripción
#'
#' Cada punto dice en qué milisegundo del audio o video comienza el texto que
#' sigue a esa posición de la transcripción.
#'
#' @param source_guid GUID de la fuente de audio o video.
#' @return `data.frame` con `position` (punto de código del texto) y `ms`.
#' @export
qda_sync_points <- function(source_guid) {
  p <- current_project()
  check_guid(source_guid, "source_guid")
  source_row(p$con, source_guid)
  sync_df(p$con, source_guid)
}

#' Reemplazar los puntos de sincronización
#'
#' @param source_guid GUID de la fuente de audio o video.
#' @param points Lista de `list(position, ms)` o `data.frame` con esas
#'   columnas. Los tiempos deben avanzar con el texto.
#' @return El número de puntos guardados (invisible).
#' @export
qda_sync_points_save <- function(source_guid, points) {
  p <- current_project()
  con <- p$con
  check_guid(source_guid, "source_guid")
  s <- media_source(con, source_guid, c("audio", "video"))
  pts <- check_sync_points(points, as.integer(s$n_codepoints), s$duration_ms)
  before <- sync_df(con, source_guid)
  if (identical(before, pts)) return(invisible(nrow(pts)))
  write_tx(function(ctx) {
    DBI::dbExecute(ctx$con, "DELETE FROM sync_point WHERE source_guid = ?", params = list(source_guid))
    if (nrow(pts))
      DBI::dbExecute(ctx$con, "INSERT INTO sync_point (source_guid, position, ms) VALUES (?, ?, ?)",
                     params = list(rep(source_guid, nrow(pts)), pts$position, pts$ms))
    log_change(ctx, "sync_point", source_guid, "update", before = list(n = nrow(before)), after = list(n = nrow(pts)))
  }, p)
  invisible(nrow(pts))
}

# Fuente de medio con sus datos; aborta si no existe o no es del tipo pedido.
media_source <- function(con, guid, kinds = c("image", "audio", "video")) {
  df <- DBI::dbGetQuery(con, "SELECT s.guid, s.name, s.kind, s.n_codepoints, m.mime, m.rel_path, m.sha256, m.bytes,
                                     m.width, m.height, m.duration_ms
                              FROM source s LEFT JOIN source_media m ON m.source_guid = s.guid
                              WHERE s.guid = ? AND s.deleted_at IS NULL", params = list(guid))
  if (nrow(df) == 0) qda_abort("E_NOT_FOUND", sprintf("No existe la fuente %s", guid), list(guid = guid))
  if (!df$kind %in% kinds || is.na(df$rel_path)) {
    what <- paste(c(image = "imagen", audio = "audio", video = "video")[kinds], collapse = " o ")
    qda_abort("E_VALIDATION", sprintf("La fuente '%s' no es de %s", df$name, what), list(guid = guid, kind = df$kind))
  }
  df
}

#' Datos y ruta local del medio de una fuente
#'
#' @param guid GUID de la fuente de imagen, audio o video.
#' @return Lista con `source_guid`, `kind`, `mime`, `path` (ruta absoluta del
#'   archivo), `sha256`, `bytes` y, si se conocen, `width`, `height` y
#'   `duration_ms`.
#' @export
qda_source_media <- function(guid) {
  p <- current_project()
  check_guid(guid, "guid")
  m <- media_source(p$con, guid)
  path <- file.path(qda_media_dir(p$path), m$rel_path)
  if (!file.exists(path))
    qda_abort("E_NOT_FOUND", sprintf("No se encuentra el archivo de '%s' en la carpeta de medios (%s). Si movi\u00f3 el proyecto, copie tambi\u00e9n la carpeta %s.",
                                     m$name, path, basename(qda_media_dir(p$path))), list(guid = guid, path = path))
  out <- list(source_guid = guid, kind = m$kind, mime = m$mime, path = normalizePath(path, winslash = "/"),
              sha256 = m$sha256, bytes = as.integer(m$bytes))
  for (k in c("width", "height", "duration_ms")) if (!is.na(m[[k]])) out[[k]] <- as.integer(m[[k]])
  out
}

# Selecciones de región e intervalo -----------------------------------------------

check_region <- function(region, m) {
  if (!is.list(region)) qda_abort("E_VALIDATION", "'region' debe tener x, y, w y h", list(param = "region"))
  v <- vapply(c("x", "y", "w", "h"), function(k) {
    if (is.null(region[[k]])) qda_abort("E_VALIDATION", sprintf("Falta '%s' en la regi\u00f3n", k), list(param = "region"))
    check_position(region[[k]], k)
  }, integer(1))
  if (v[["w"]] == 0 || v[["h"]] == 0)
    qda_abort("E_INVALID_RANGE", "La regi\u00f3n debe tener ancho y alto mayores que cero", as.list(v))
  if (!is.na(m$width) && (v[["x"]] + v[["w"]] > m$width || v[["y"]] + v[["h"]] > m$height))
    qda_abort("E_INVALID_RANGE", sprintf("La regi\u00f3n se sale de la imagen (%d \u00d7 %d p\u00edxeles)", m$width, m$height),
              c(as.list(v), list(width = as.integer(m$width), height = as.integer(m$height))))
  v
}

check_timespan <- function(time, m) {
  if (!is.list(time)) qda_abort("E_VALIDATION", "'time' debe tener start_ms y end_ms", list(param = "time"))
  s <- check_position(time$start_ms, "start_ms")
  e <- check_position(time$end_ms, "end_ms")
  if (s >= e) qda_abort("E_INVALID_RANGE", "El intervalo debe terminar despu\u00e9s de empezar", list(start_ms = s, end_ms = e))
  if (!is.na(m$duration_ms) && e > m$duration_ms)
    qda_abort("E_INVALID_RANGE", sprintf("El intervalo termina despu\u00e9s del final del medio (%s)", format_ms(m$duration_ms)),
              list(start_ms = s, end_ms = e, duration_ms = as.integer(m$duration_ms)))
  c(start_ms = s, end_ms = e)
}

format_ms <- function(ms) {
  ms <- as.integer(ms)
  h <- ms %/% 3600000L; mi <- (ms %/% 60000L) %% 60L; s <- (ms %/% 1000L) %% 60L
  ifelse(h > 0, sprintf("%d:%02d:%02d", h, mi, s), sprintf("%d:%02d", mi, s))
}

#' Codificar una región de imagen o un intervalo de audio o video
#'
#' @param source_guid GUID de la fuente.
#' @param code_guid GUID del código.
#' @param region Para imágenes: `list(x, y, w, h)` en píxeles de la imagen
#'   original, con origen arriba a la izquierda.
#' @param time Para audio y video: `list(start_ms, end_ms)`, final exclusivo.
#' @param guid GUID propuesto para la codificación.
#' @return Lista con `selection` y `coding`.
#' @export
qda_coding_add_media <- function(source_guid, code_guid, region = NULL, time = NULL, guid = NULL) {
  p <- current_project()
  con <- p$con
  check_guid(source_guid, "source_guid")
  if (is.null(region) == is.null(time))
    qda_abort("E_VALIDATION", "Indique 'region' (imagen) o 'time' (audio o video), uno de los dos", list(param = "region"))
  m <- media_source(con, source_guid, if (!is.null(region)) "image" else c("audio", "video"))
  if (!is.null(region)) {
    v <- check_region(region, m)
    find <- list("SELECT guid FROM selection WHERE source_guid = ? AND kind = 'region' AND x = ? AND y = ? AND w = ? AND h = ?
                  AND deleted_at IS NULL ORDER BY created_at LIMIT 1", list(source_guid, v[["x"]], v[["y"]], v[["w"]], v[["h"]]))
    same <- function(sel) identical(sel$kind, "region") && sel$x == v[["x"]] && sel$y == v[["y"]] && sel$w == v[["w"]] && sel$h == v[["h"]]
    insert <- function(ctx, g) DBI::dbExecute(ctx$con,
      "INSERT INTO selection (guid, source_guid, kind, x, y, w, h, created_by, created_at, modified_by, modified_at)
       VALUES (?, ?, 'region', ?, ?, ?, ?, ?, ?, ?, ?)",
      params = list(g, source_guid, v[["x"]], v[["y"]], v[["w"]], v[["h"]], ctx$user, ctx$now, ctx$user, ctx$now))
  } else {
    v <- check_timespan(time, m)
    find <- list("SELECT guid FROM selection WHERE source_guid = ? AND kind = 'time' AND start_ms = ? AND end_ms = ?
                  AND deleted_at IS NULL ORDER BY created_at LIMIT 1", list(source_guid, v[["start_ms"]], v[["end_ms"]]))
    same <- function(sel) identical(sel$kind, "time") && sel$start_ms == v[["start_ms"]] && sel$end_ms == v[["end_ms"]]
    insert <- function(ctx, g) DBI::dbExecute(ctx$con,
      "INSERT INTO selection (guid, source_guid, kind, start_ms, end_ms, created_by, created_at, modified_by, modified_at)
       VALUES (?, ?, 'time', ?, ?, ?, ?, ?, ?)",
      params = list(g, source_guid, v[["start_ms"]], v[["end_ms"]], ctx$user, ctx$now, ctx$user, ctx$now))
  }
  code <- code_live(con, code_guid, "code_guid")
  if (!isTRUE(as.logical(code$is_codable)))
    qda_abort("E_VALIDATION", sprintf("El c\u00f3digo '%s' no admite codificaciones", code$name), list(code_guid = code_guid))
  if (!is.null(guid)) {
    check_guid(guid, "guid")
    old <- get_row(con, "coding", guid)
    if (!is.null(old)) {
      sel <- get_row(con, "selection", old$selection_guid)
      if (is.null(old$deleted_at) && old$code_guid == code_guid && sel$source_guid == source_guid && same(sel))
        return(list(selection = selection_obj(con, old$selection_guid), coding = coding_obj(old)))
      qda_abort("E_CONFLICT", sprintf("El GUID %s ya est\u00e1 en uso", guid), list(guid = guid))
    }
  }
  sel_guid <- DBI::dbGetQuery(con, find[[1]], params = find[[2]])$guid
  if (length(sel_guid)) {
    dup <- DBI::dbGetQuery(con, "SELECT guid FROM coding WHERE selection_guid = ? AND code_guid = ? AND created_by = ?
                                 AND deleted_at IS NULL", params = list(sel_guid, code_guid, p$user$guid))
    if (nrow(dup))
      qda_abort("E_CONFLICT", "Ese c\u00f3digo ya est\u00e1 aplicado a esa selecci\u00f3n", list(coding_guid = dup$guid[1]))
  }
  g <- guid %||% new_guid()
  sel_guid <- write_tx(function(ctx) {
    if (!length(sel_guid)) {
      sel_guid <- new_guid()
      insert(ctx, sel_guid)
      log_change(ctx, "selection", sel_guid, "create", after = get_row(ctx$con, "selection", sel_guid))
    }
    DBI::dbExecute(ctx$con,
      "INSERT INTO coding (guid, selection_guid, code_guid, origin, created_by, created_at) VALUES (?, ?, ?, 'human', ?, ?)",
      params = list(g, sel_guid, code_guid, ctx$user, ctx$now))
    log_change(ctx, "coding", g, "create", after = get_row(ctx$con, "coding", g))
    sel_guid
  }, p)
  list(selection = selection_obj(con, sel_guid), coding = coding_obj(get_row(con, "coding", g)))
}

# Importación de medios --------------------------------------------------------

# Empareja cada medio con una transcripción: primero un archivo del mismo lote
# con el mismo nombre (sin extensión); si no hay, un .vtt o .srt con ese nombre
# en la misma carpeta. Devuelve, por cada ruta, el índice o la ruta de su
# transcripción (NA si no tiene) y qué rutas del lote quedan consumidas.
pair_transcripts <- function(paths, kinds, fmts) {
  stem <- tolower(tools::file_path_sans_ext(basename(paths)))
  partner <- rep(NA_character_, length(paths))
  used <- rep(FALSE, length(paths))
  for (i in which(kinds %in% c("audio", "video"))) {
    cand <- which(!used & is.na(kinds) & stem == stem[i] & fmts %in% transcript_formats)
    if (length(cand)) {
      # Con tiempos primero.
      cand <- cand[order(match(fmts[cand], transcript_formats))]
      partner[i] <- paths[cand[1]]
      used[cand[1]] <- TRUE
      next
    }
    dir <- dirname(paths[i])
    if (!dir.exists(dir)) next
    near <- list.files(dir, full.names = TRUE)
    near <- near[tolower(tools::file_path_sans_ext(basename(near))) == stem[i] &
                 tolower(tools::file_ext(near)) %in% c("vtt", "srt")]
    near <- near[order(match(tolower(tools::file_ext(near)), c("vtt", "srt")))]
    if (length(near)) partner[i] <- near[1]
  }
  list(partner = partner, used = used)
}

# Prepara un medio para importar (sin escribir en el proyecto). Devuelve una
# lista con lo que se guardará, o un texto con el motivo para omitirlo.
prepare_media <- function(con, path, kind, transcript = NA_character_, in_batch = TRUE) {
  ext <- tolower(tools::file_ext(path))
  sha_orig <- file_sha256(path)
  dup <- DBI::dbGetQuery(con, "SELECT s.name FROM source s JOIN source_media m ON m.source_guid = s.guid
                               WHERE s.deleted_at IS NULL AND m.sha256 = ?", params = list(sha_orig))
  if (!nrow(dup)) {
    dup <- DBI::dbGetQuery(con, "SELECT s.name FROM change_log l JOIN source s ON s.guid = l.entity_guid
                                 WHERE l.entity = 'source' AND l.operation = 'import' AND s.deleted_at IS NULL
                                 AND l.after LIKE ?", params = list(sprintf("%%\"original_sha256\":\"%s\"%%", sha_orig)))
  }
  if (nrow(dup)) return(sprintf("ya importada como '%s'", dup$name[1]))
  warnings <- character()
  file <- path; stored_ext <- ext
  if (kind == "image") {
    wh <- tryCatch(image_size(path), error = function(e) NULL)
    if (is.null(wh) || any(!is.finite(wh)) || any(wh <= 0)) return("no se pudo leer la imagen (\u00bfest\u00e1 da\u00f1ada?)")
    info <- list(width = as.integer(wh[1]), height = as.integer(wh[2]))
  } else {
    to <- media_convert_to[ext]
    if (!is.na(to) && isTRUE(getOption("codifica.media_convert", TRUE))) {
      conv <- convert_media(path, to)
      if (!is.null(conv)) {
        file <- conv; stored_ext <- unname(to)
        warnings <- c(warnings, sprintf("Se convirti\u00f3 a %s para que Positron pueda reproducirlo; el original queda en la carpeta de medios.",
                                        if (to == "webm") "WebM" else "Ogg"))
      } else {
        warnings <- c(warnings, paste0("Positron podr\u00eda no reproducir este archivo (", toupper(ext),
          "). Para convertirlo al importar, instale el paquete av con install.packages(\"av\") y vuelva a importarlo, o gu\u00e1rdelo como WebM, MP3 u Ogg."))
      }
    }
    info <- av_info(file)
    if (is.null(info$duration_ms))
      warnings <- c(warnings, "No se pudo leer la duraci\u00f3n; los intervalos no se comprobar\u00e1n contra el final del medio. Instale el paquete av para leerla.")
    if (kind == "audio") info$width <- info$height <- NULL
  }
  text <- ""; points <- data.frame(position = integer(), ms = integer()); tfmt <- NA_character_
  if (!is.na(transcript)) {
    tfmt <- resolve_format(transcript, "auto")
    res <- tryCatch(
      if (tfmt %in% c("srt", "vtt")) timed_transcript(transcript, tfmt) else c(convert_file(transcript, tfmt), list(points = NULL)),
      error = function(e) if (inherits(e, "qda_error")) stop(e) else conditionMessage(e))
    if (is.character(res)) {
      warnings <- c(warnings, sprintf("No se pudo leer la transcripci\u00f3n '%s': %s", basename(transcript), res))
    } else {
      text <- res$text
      if (!is.null(res$points)) points <- res$points
      msg <- sprintf("Se us\u00f3 '%s' como transcripci\u00f3n", basename(transcript))
      msg <- if (nrow(points)) paste0(msg, sprintf(", con %d puntos de sincronizaci\u00f3n.", nrow(points)))
             else paste0(msg, "; no trae marcas de tiempo, puede agregarlas en el visor.")
      if (!in_batch) msg <- paste(msg, "(estaba en la misma carpeta y con el mismo nombre)")
      warnings <- c(warnings, msg)
      if (!is.null(info$duration_ms)) points <- points[points$ms <= info$duration_ms, , drop = FALSE]
    }
  }
  list(kind = kind, path = path, file = file, ext = ext, stored_ext = stored_ext, mime = media_mime_of(stored_ext),
       sha256 = if (identical(file, path)) sha_orig else file_sha256(file), original_sha256 = sha_orig,
       bytes = file.info(file)$size, info = info, text = text, points = points, transcript = transcript,
       transcript_format = tfmt, warnings = warnings)
}

# Copia el medio a la carpeta del proyecto e inserta la fuente. Devuelve el GUID.
insert_media_source <- function(ctx, name, t, media_dir, copied) {
  g <- new_guid()
  dir.create(media_dir, showWarnings = FALSE, recursive = TRUE)
  rel <- paste0(g, ".", t$stored_ext)
  dest <- file.path(media_dir, rel)
  if (!file.copy(t$file, dest)) stop(sprintf("no se pudo copiar '%s' a %s", basename(t$path), media_dir))
  assign("files", c(get("files", copied), dest), envir = copied)
  if (!identical(t$file, t$path)) {
    orig <- file.path(media_dir, paste0(g, ".original.", t$ext))
    if (file.copy(t$path, orig)) assign("files", c(get("files", copied), orig), envir = copied)
  }
  if (!is.na(t$transcript)) {
    tr <- file.path(media_dir, paste0(g, ".transcripcion.", tolower(tools::file_ext(t$transcript))))
    if (file.copy(t$transcript, tr)) assign("files", c(get("files", copied), tr), envir = copied)
  }
  txt <- t$text
  sha <- text_sha256(txt)
  n <- nchar(txt, type = "chars")
  DBI::dbExecute(ctx$con,
    "INSERT INTO source (guid, name, description, plain_text, sha256, n_codepoints, original_format, original_blob,
       kind, created_by, created_at, modified_by, modified_at)
     VALUES (?, ?, NULL, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)",
    params = list(g, name, txt, sha, n, t$ext, t$kind, ctx$user, ctx$now, ctx$user, ctx$now))
  DBI::dbExecute(ctx$con,
    "INSERT INTO source_media (source_guid, mime, rel_path, sha256, bytes, width, height, duration_ms)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    params = list(g, t$mime, rel, t$sha256, as.numeric(t$bytes), t$info$width %||% NA_integer_,
                  t$info$height %||% NA_integer_, t$info$duration_ms %||% NA_integer_))
  if (nrow(t$points))
    DBI::dbExecute(ctx$con, "INSERT INTO sync_point (source_guid, position, ms) VALUES (?, ?, ?)",
                   params = list(rep(g, nrow(t$points)), t$points$position, t$points$ms))
  log_change(ctx, "source", g, "import", after = list(name = name, kind = t$kind, sha256 = sha, n_codepoints = n,
                                                     media_sha256 = t$sha256, original_sha256 = t$original_sha256))
  g
}

# Texto que representa una selección que no es de texto, para la tabla de
# segmentos: el trozo de transcripción que cubre un intervalo sincronizado, o
# una descripción entre corchetes.
media_selection_text <- function(kind, x, y, w, h, start_ms, end_ms, plain_text, points) {
  if (kind == "region") return(sprintf("[regi\u00f3n %d \u00d7 %d en (%d, %d)]", as.integer(w), as.integer(h), as.integer(x), as.integer(y)))
  rng <- time_to_text(points, nchar(plain_text, type = "chars"), start_ms, end_ms)
  label <- sprintf("[%s \u2013 %s]", format_ms(start_ms), format_ms(end_ms))
  if (rng[2] > rng[1]) paste(label, trimws(substr(plain_text, rng[1] + 1L, rng[2]))) else label
}

# Métodos del contrato (etapa B, multimedia) ------------------------------------

rpc_handlers_media <- list(
  "source.media" = function(a) list(media = qda_source_media(a$guid)),
  "coding.addRegion" = function(a) qda_coding_add_media(a$source_guid, a$code_guid, a$region, a$time, a$guid),
  "sync.list" = function(a) list(points = df_rows(qda_sync_points(a$source_guid))),
  "sync.save" = function(a) list(n = qda_sync_points_save(a$source_guid, a$points %||% list()))
)
