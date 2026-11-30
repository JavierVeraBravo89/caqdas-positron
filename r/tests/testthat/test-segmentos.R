test_that("criterio de \u00e9xito: tres l\u00edneas devuelven 26 filas con las columnas del contrato", {
  f <- local_ref_project()
  qda_close()
  library(codifica)
  qda_open(f, "Javier")
  seg <- qda_segments()
  expect_equal(nrow(seg), 26L)
  schema <- qda_contract()$components$schemas$SegmentRow
  # Las columnas de región e intervalo (start_ms, end_ms, x, y, w, h) son la
  # forma plana de region y time del contrato.
  expect_true(all(setdiff(names(seg), codifica:::segment_media_columns) %in% names(schema$properties)))
  expect_true(all(seg$kind == "text"))
  expect_true(all(unlist(schema$required) %in% names(seg)))
  expect_type(seg$start, "integer")
  expect_true(all(seg$origin == "human"))
  expect_true(all(seg$coder == "Referencia"))
})

test_that("filtros por c\u00f3digo, fuente, usuario y texto", {
  f <- local_ref_project()
  emo <- code_guid("Emociones")
  expect_equal(nrow(qda_segments(code_guids = emo)), 7L)
  expect_equal(nrow(qda_segments(source_guids = source_guid("E01.txt"))), 7L)
  expect_equal(nrow(qda_segments(code_guids = emo, source_guids = source_guid("E04.txt"))), 2L)
  expect_equal(nrow(qda_segments(text = "PASTILLA")), 4L)
  qda_open(f, "Berta")
  qda_coding_add(source_guid("E02.txt"), 0, 10, emo)
  expect_equal(nrow(qda_segments(users = "Berta")), 1L)
  expect_equal(nrow(qda_segments(users = qda_project()$user$guid)), 1L)
  expect_equal(nrow(qda_segments()), 27L)
})

test_that("la b\u00fasqueda devuelve posiciones en puntos de c\u00f3digo", {
  local_ref_project()
  hits <- qda_search("bandera")
  expect_equal(nrow(hits), 1L)
  src <- qda_source(hits$source_guid)
  expect_identical(qda_span_text(src$text, hits$start, hits$end), "bandera")
  # Después de emojis y combinantes las posiciones siguen en puntos de código.
  h2 <- qda_search("al final")
  expect_identical(qda_span_text(src$text, h2$start, h2$end), "al final")
  expect_equal(nrow(qda_search("pastilla")), 5L)
  expect_equal(nrow(qda_search("PASTILLA")), 0L)
  expect_equal(nrow(qda_search("PASTILLA", ignore_case = TRUE)), 5L)
  expect_equal(nrow(qda_search("pastilla", source_guids = source_guid("E04.txt"))), 2L)
  expect_error(qda_search(""), class = "E_VALIDATION")
  expect_equal(nrow(qda_search("aa")), nrow(qda_search("aa")))
})

test_that("qda_changes lista las fuentes afectadas desde una revisi\u00f3n", {
  local_ref_project()
  rev <- qda_project()$revision
  ch0 <- qda_changes(rev)
  expect_length(ch0$sources, 0)
  expect_false(ch0$codes)
  qda_coding_add(source_guid("E02.txt"), 0, 5, code_guid("Olvido"))
  qda_note_save("memo")
  ch <- qda_changes(rev)
  expect_equal(unlist(ch$sources), source_guid("E02.txt"))
  expect_true(ch$codes)
  expect_true(ch$notes)
  expect_false(ch$full_reload)
  # Borrar un código afecta las fuentes de sus codificaciones.
  rev2 <- qda_project()$revision
  qda_code_delete(code_guid("Costo"))
  expect_equal(unlist(qda_changes(rev2)$sources), source_guid("E01.txt"))
  expect_true(qda_changes(10^6)$full_reload)
  expect_length(qda_changes(0)$sources, 5)
})

test_that("qda_sync asigna solo si cambi\u00f3 la revisi\u00f3n y no imprime", {
  f <- local_ref_project()
  env <- new.env()
  expect_silent(r1 <- qda_sync(f, envir = env))
  expect_true(r1)
  expect_equal(nrow(env$segmentos), 26L)
  expect_silent(r2 <- qda_sync(f, envir = env))
  expect_false(r2)
  expect_invisible(qda_sync(f, envir = env))
  qda_coding_add(source_guid("E02.txt"), 0, 5, code_guid("Olvido"))
  expect_true(qda_sync(f, envir = env))
  expect_equal(nrow(env$segmentos), 27L)
  rm("segmentos", envir = env)
  expect_true(qda_sync(f, envir = env))
  expect_output(print(nrow(env$segmentos)), "27")
  # Sin ruta usa el proyecto abierto; otro nombre es otro objeto.
  expect_true(qda_sync(name = "seg2", envir = env))
  expect_equal(nrow(env$seg2), 27L)
})
