media_file <- function(name) ref_file("medios", name)

# Proyecto vacío con la imagen y el audio (con su transcripción VTT) de referencia.
local_media_project <- function(env = parent.frame()) {
  f <- local_empty_project(env)
  r <- qda_import_text(c(media_file("M01-sala-de-espera.png"), media_file("M02-entrevista.wav"),
                         media_file("M02-entrevista.vtt")))
  list(file = f, img = r$imported$guid[1], aud = r$imported$guid[2], report = r,
       code = qda_code_add("Rutinas")$guid, code2 = qda_code_add("Olvido")$guid)
}

test_that("la carpeta de medios lleva el nombre del proyecto", {
  expect_equal(qda_media_dir("/a/b/estudio.qda"), "/a/b/estudio.qda-media")
  expect_equal(qda_media_dir("/a/b/estudio.QDA"), "/a/b/estudio.qda-media")
  expect_equal(qda_media_dir("/a/b/estudio"), "/a/b/estudio.qda-media")
})

test_that("se leen ancho y alto de PNG, JPEG, GIF, WebP y BMP", {
  skip_if(!nzchar(Sys.which("convert")), "sin ImageMagick")
  d <- withr::local_tempdir()
  for (ext in c("png", "jpg", "gif", "webp", "bmp")) {
    f <- file.path(d, paste0("x.", ext))
    system2("convert", c("-size", "37x21", "xc:red", f))
    skip_if(!file.exists(f), paste("ImageMagick sin", ext))
    expect_equal(codifica:::image_size(f), c(37, 21), info = ext)
  }
  writeLines("no es imagen", file.path(d, "y.png"))
  expect_null(codifica:::image_size(file.path(d, "y.png")))
})

test_that("importar un audio con su VTT deja la transcripción y los puntos de sincronización", {
  m <- local_media_project()
  expect_equal(nrow(m$report$imported), 2L)
  expect_match(m$report$warnings$message, "M02-entrevista.vtt", fixed = TRUE)
  s <- qda_source(m$aud)
  expect_equal(s$kind, "audio")
  expect_equal(s$original_format, "wav")
  expect_match(s$text, "^Entrevistadora: ¿Cómo")
  expect_match(s$text, "Participante: La dejo al lado", fixed = TRUE)
  pts <- qda_sync_points(m$aud)
  expect_equal(pts$ms, c(0L, 3500L, 8000L, 12000L))
  expect_equal(pts$position[4], s$n_codepoints)
  expect_equal(substr(s$text, pts$position[2] + 1L, pts$position[2] + 13L), "Participante:")
  info <- qda_source_media(m$aud)
  expect_equal(info$duration_ms, 12000L)
  expect_true(file.exists(info$path))
  expect_equal(info$sha256, codifica:::file_sha256(media_file("M02-entrevista.wav")))
  img <- qda_source_media(m$img)
  expect_equal(c(img$width, img$height), c(240L, 160L))
  expect_equal(img$mime, "image/png")
  expect_equal(qda_source(m$img)$text, "")
  # La transcripción se guarda junto al medio y no entra como fuente aparte.
  expect_setequal(qda_sources()$name, c("M01-sala-de-espera.png", "M02-entrevista.wav"))
  expect_true(any(grepl("transcripcion\\.vtt$", list.files(qda_media_dir()))))
})

test_that("un VTT con el mismo nombre en la carpeta se usa sin que se pida", {
  local_empty_project()
  d <- withr::local_tempdir()
  file.copy(c(media_file("M02-entrevista.wav"), media_file("M02-entrevista.vtt")), d)
  r <- qda_import_text(file.path(d, "M02-entrevista.wav"))
  expect_match(r$warnings$message, "misma carpeta")
  expect_equal(nrow(qda_sync_points(r$imported$guid)), 4L)
  # Sin transcripción: texto vacío y sin puntos.
  local_empty_project()
  file.remove(file.path(d, "M02-entrevista.vtt"))
  r <- qda_import_text(file.path(d, "M02-entrevista.wav"))
  expect_equal(qda_source(r$imported$guid)$n_codepoints, 0L)
  expect_equal(nrow(qda_sync_points(r$imported$guid)), 0L)
})

test_that("una transcripción sin tiempos queda como texto y avisa", {
  local_empty_project()
  d <- withr::local_tempdir()
  file.copy(media_file("M02-entrevista.wav"), d)
  writeLines(c("P: Me cuesta acordarme.", "", "E: ¿Por qué?"), file.path(d, "M02-entrevista.txt"))
  r <- qda_import_text(file.path(d, c("M02-entrevista.wav", "M02-entrevista.txt")))
  expect_equal(nrow(r$imported), 1L)
  expect_match(r$warnings$message, "no trae marcas de tiempo")
  expect_match(qda_source(r$imported$guid)$text, "Me cuesta acordarme")
})

test_that("un medio repetido o de formato no admitido queda omitido con su motivo", {
  m <- local_media_project()
  r <- qda_import_text(media_file("M01-sala-de-espera.png"))
  expect_equal(nrow(r$imported), 0L)
  expect_match(r$skipped$reason, "ya importada")
  d <- withr::local_tempdir()
  writeLines("x", file.path(d, "foto.tif"))
  writeLines("x", file.path(d, "rota.png"))
  r <- qda_import_text(file.path(d, c("foto.tif", "rota.png")))
  expect_match(r$skipped$reason[1], "TIFF")
  expect_match(r$skipped$reason[2], "no se pudo leer la imagen")
  expect_length(list.files(qda_media_dir()), 3L)
})

test_that("se codifican regiones e intervalos, y se reutiliza la misma selección", {
  m <- local_media_project()
  a <- qda_coding_add_media(m$img, m$code, region = list(x = 10, y = 10, w = 100, h = 80))
  expect_equal(a$selection$kind, "region")
  expect_equal(a$selection$region, list(x = 10L, y = 10L, w = 100L, h = 80L))
  expect_equal(c(a$selection$start, a$selection$end), c(0L, 0L))
  b <- qda_coding_add_media(m$img, m$code2, region = list(x = 10, y = 10, w = 100, h = 80))
  expect_equal(b$selection$guid, a$selection$guid)
  expect_length(b$selection$codings, 2L)
  expect_error(qda_coding_add_media(m$img, m$code, region = list(x = 10, y = 10, w = 100, h = 80)), class = "E_CONFLICT")
  t <- qda_coding_add_media(m$aud, m$code, time = list(start_ms = 3500, end_ms = 8000), guid = "0c7a1e2b-5d4f-4a3e-9b1c-2d3e4f5a6b7c")
  expect_equal(t$selection$time, list(start_ms = 3500L, end_ms = 8000L))
  # Idempotente con el mismo GUID.
  t2 <- qda_coding_add_media(m$aud, m$code, time = list(start_ms = 3500, end_ms = 8000), guid = "0c7a1e2b-5d4f-4a3e-9b1c-2d3e4f5a6b7c")
  expect_equal(t2$coding$guid, t$coding$guid)
  # Errores claros.
  expect_error(qda_coding_add_media(m$img, m$code, region = list(x = 200, y = 10, w = 100, h = 80)), "240 × 160",
               class = "E_INVALID_RANGE")
  expect_error(qda_coding_add_media(m$img, m$code, region = list(x = 0, y = 0, w = 0, h = 8)), class = "E_INVALID_RANGE")
  expect_error(qda_coding_add_media(m$aud, m$code, time = list(start_ms = 9000, end_ms = 13000)), class = "E_INVALID_RANGE")
  expect_error(qda_coding_add_media(m$aud, m$code, time = list(start_ms = 5, end_ms = 5)), class = "E_INVALID_RANGE")
  expect_error(qda_coding_add_media(m$img, m$code, time = list(start_ms = 0, end_ms = 5)), class = "E_VALIDATION")
  expect_error(qda_coding_add_media(m$aud, m$code, region = list(x = 0, y = 0, w = 5, h = 5)), class = "E_VALIDATION")
  expect_error(qda_coding_add_media(m$img, m$code), class = "E_VALIDATION")
  expect_error(qda_selection_update(a$selection$guid, 0, 5), class = "E_VALIDATION")
  # Quitar la codificación borra la selección cuando queda vacía.
  qda_coding_remove(t$coding$guid)
  expect_false(any(qda_segments()$kind == "time"))
  # La transcripción se codifica como cualquier texto.
  x <- qda_coding_add(m$aud, 56, 130, m$code2)
  expect_null(x$selection$kind)
})

test_that("la tabla de segmentos describe regiones e intervalos con su trozo de transcripción", {
  m <- local_media_project()
  qda_coding_add_media(m$img, m$code, region = list(x = 130, y = 30, w = 100, h = 120))
  qda_coding_add_media(m$aud, m$code, time = list(start_ms = 3600, end_ms = 7900))
  seg <- qda_segments()
  expect_true(all(c("kind", "start_ms", "end_ms", "x", "y", "w", "h") %in% names(seg)))
  r <- seg[seg$kind == "region", ]
  expect_equal(r$text, "[región 100 × 120 en (130, 30)]")
  t <- seg[seg$kind == "time", ]
  expect_match(t$text, "^\\[0:03 – 0:07\\] Participante: La dejo al lado")
  expect_false(grepl("Entrevistadora", t$text))
  rows <- rpc("segments.query")$result$segments
  kinds <- vapply(rows, function(r) r$kind %||% "text", "")
  expect_setequal(kinds, c("region", "time"))
  expect_equal(rows[[which(kinds == "time")]]$time, list(start_ms = 3600L, end_ms = 7900L))
  for (r in rows) expect_identical(codifica:::json_validate(r, list(`$ref` = "#/components/schemas/SegmentRow")), character())
})

test_that("guardar puntos de sincronización valida el orden y el largo", {
  m <- local_media_project()
  rev <- qda_project()$revision
  expect_equal(qda_sync_points_save(m$aud, list(list(position = 0, ms = 0), list(position = 100, ms = 5000))), 2L)
  expect_equal(qda_sync_points(m$aud)$ms, c(0L, 5000L))
  expect_true(m$aud %in% unlist(qda_changes(rev)$sources))
  expect_error(qda_sync_points_save(m$aud, list(list(position = 0, ms = 10), list(position = 5, ms = 0))), "avanzar",
               class = "E_VALIDATION")
  expect_error(qda_sync_points_save(m$aud, list(list(position = 9999, ms = 0))), class = "E_INVALID_RANGE")
  expect_error(qda_sync_points_save(m$aud, list(list(position = 0, ms = 99999))), class = "E_INVALID_RANGE")
  expect_error(qda_sync_points_save(m$aud, list(list(position = 3, ms = 1), list(position = 3, ms = 2))), class = "E_VALIDATION")
  expect_error(qda_sync_points_save(m$img, list()), class = "E_VALIDATION")
  expect_equal(qda_sync_points_save(m$aud, list()), 0L)
})

test_that("de tiempo a texto: cada punto abre un trozo que dura hasta el siguiente", {
  pts <- data.frame(position = c(0L, 10L, 20L), ms = c(0L, 1000L, 2000L))
  expect_equal(codifica:::time_to_text(pts, 30L, 1000L, 2000L), c(10L, 20L))
  expect_equal(codifica:::time_to_text(pts, 30L, 500L, 1500L), c(0L, 20L))
  expect_equal(codifica:::time_to_text(pts, 30L, 2500L, 9000L), c(20L, 30L))
  expect_equal(codifica:::time_to_text(pts[0, ], 30L, 0L, 10L), c(0L, 0L))
})

test_that("los análisis cuentan regiones e intervalos", {
  m <- local_media_project()
  qda_coding_add_media(m$img, m$code, region = list(x = 0, y = 0, w = 100, h = 100))
  qda_coding_add_media(m$img, m$code2, region = list(x = 50, y = 50, w = 100, h = 100))
  qda_coding_add_media(m$aud, m$code, time = list(start_ms = 3500, end_ms = 8000))
  qda_coding_add(m$aud, 60, 80, m$code2)
  f <- qda_frequencies()
  expect_equal(f$n_codings[f$code_name == "Rutinas"], 2L)
  # El intervalo cuenta como el trozo de transcripción [56, 132).
  expect_equal(f$n_codepoints[f$code_name == "Rutinas"], 76L)
  co <- qda_cooccurrence(mode = "overlap")
  expect_equal(co$n[co$code_a_name %in% c("Rutinas", "Olvido") & co$code_b_name %in% c("Rutinas", "Olvido")], 2L)
  w <- qda_words(scope = "codings")
  expect_true("cepillo" %in% w$word)
})

test_that("exportar a texto y restaurar conserva medios y puntos", {
  m <- local_media_project()
  qda_coding_add_media(m$img, m$code, region = list(x = 1, y = 2, w = 3, h = 4))
  d <- withr::local_tempdir()
  qda_export_text(d)
  expect_true(file.exists(file.path(d, "tablas", "source_media.jsonl")))
  expect_true(file.exists(file.path(d, "tablas", "sync_point.jsonl")))
  g <- withr::local_tempfile(fileext = ".qda")
  qda_restore_text(d, g)
  con <- DBI::dbConnect(RSQLite::SQLite(), g)
  withr::defer(DBI::dbDisconnect(con))
  expect_equal(DBI::dbGetQuery(con, "SELECT count(*) AS n FROM sync_point")$n, 4L)
  expect_equal(DBI::dbGetQuery(con, "SELECT kind, x, h FROM selection")$h, 4L)
})

test_that("un proyecto de esquema 1 migra con sus codificaciones como tramos de texto", {
  f <- withr::local_tempfile(fileext = ".qda")
  file.copy(test_path("fixtures", "referencia-v1.qda"), f)
  local_ref_project()
  before <- qda_segments()[, codifica:::segment_columns]
  before$coding_guid <- before$selection_guid <- before$source_guid <- before$code_guid <- before$created_at <- NULL
  qda_close()
  qda_open(f, "Ana")
  withr::defer(qda_close())
  expect_equal(qda_project()$schema_version, codifica:::latest_schema_version())
  after <- qda_segments()
  expect_equal(nrow(after), 26L)
  expect_equal(after[, names(before)], before)
  expect_true(all(after$kind == "text"))
  expect_true(all(qda_sources()$guid %in% DBI::dbGetQuery(qda_project_con(), "SELECT guid FROM source WHERE kind = 'text'")$guid))
})

test_that("falta el archivo del medio: error con la carpeta que hay que copiar", {
  m <- local_media_project()
  unlink(list.files(qda_media_dir(), full.names = TRUE, pattern = "\\.png$"))
  expect_error(qda_source_media(m$img), "qda-media", class = "E_NOT_FOUND")
})

test_that("un M4A se convierte a Ogg para que Positron lo reproduzca", {
  skip_on_cran()
  ff <- Sys.which("ffmpeg")
  skip_if(!nzchar(ff), "sin ffmpeg para preparar el archivo")
  skip_if(!requireNamespace("av", quietly = TRUE) && !nzchar(ff))
  d <- withr::local_tempdir()
  src <- file.path(d, "voz.m4a")
  system2(ff, c("-loglevel", "error", "-f", "lavfi", "-i", "sine=duration=1", "-c:a", "aac", shQuote(src)))
  skip_if(!file.exists(src), "ffmpeg sin AAC")
  local_empty_project()
  r <- qda_import_text(src)
  expect_match(r$warnings$message[1], "Ogg")
  info <- qda_source_media(r$imported$guid)
  expect_equal(info$mime, "audio/ogg")
  expect_match(info$path, "\\.ogg$")
  expect_true(any(grepl("\\.original\\.m4a$", list.files(qda_media_dir()))))
  expect_equal(qda_source(r$imported$guid)$original_format, "m4a")
  # El original sirve para reconocer la repetición.
  expect_match(qda_import_text(src)$skipped$reason, "ya importada")
})
