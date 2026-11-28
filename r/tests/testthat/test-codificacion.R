test_that("las 26 codificaciones de referencia recuperan su texto exacto", {
  local_ref_project()
  ref <- read_ref("codificacion_de_referencia.csv")
  seg <- qda_segments()
  expect_equal(nrow(seg), 26L)
  for (i in seq_len(nrow(ref))) {
    hit <- seg[seg$source_name == ref$fuente[i] & seg$start == ref$inicio[i] & seg$end == ref$fin[i] &
                 seg$code_name == ref$codigo[i], ]
    expect_equal(nrow(hit), 1L, info = paste(ref$fuente[i], ref$inicio[i]))
    expect_identical(hit$text, ref$texto[i], info = paste(ref$fuente[i], ref$inicio[i]))
    src <- qda_source(hit$source_guid)
    expect_identical(qda_span_text(src$text, hit$start, hit$end), ref$texto[i])
  }
  x01 <- seg[seg$source_name == "X01-caracteres.txt", ]
  expect_equal(nrow(x01), 4L)
})

test_that("coding.add reutiliza el tramo y valida rangos y c\u00f3digos", {
  local_ref_project()
  e04 <- source_guid("E04.txt")
  sel <- DBI::dbGetQuery(qda_project_con(), "SELECT count(*) AS n FROM selection WHERE start_pos = 264 AND end_pos = 329")$n
  expect_equal(sel, 1L)
  n <- qda_source(e04)$n_codepoints
  olvido <- code_guid("Olvido")
  expect_error(qda_coding_add(e04, 10, 5, olvido), class = "E_INVALID_RANGE")
  expect_error(qda_coding_add(e04, 10, 10, olvido), class = "E_INVALID_RANGE")
  expect_error(qda_coding_add(e04, 0, n + 1, olvido), class = "E_INVALID_RANGE")
  expect_error(qda_coding_add(e04, -1, 3, olvido), class = "E_VALIDATION")
  expect_error(qda_coding_add(e04, 1.5, 3, olvido), class = "E_VALIDATION")
  r <- qda_coding_add(e04, 0, n, olvido)
  expect_equal(r$selection$end, n)
  err <- tryCatch(qda_coding_add(e04, 0, n, olvido), error = identity)
  expect_s3_class(err, "E_CONFLICT")
  expect_equal(err$details$coding_guid, r$coding$guid)
  qda_code_update(olvido, list(is_codable = FALSE))
  expect_error(qda_coding_add(e04, 0, 3, olvido), class = "E_VALIDATION")
})

test_that("quitar una codificaci\u00f3n borra el tramo solo si queda vac\u00edo y sin memos", {
  local_ref_project()
  seg <- qda_segments()
  doble <- seg[seg$source_name == "E04.txt" & seg$start == 264, ]
  qda_coding_remove(doble$coding_guid[1])
  expect_equal(sum(qda_segments()$selection_guid == doble$selection_guid[1]), 1L)
  # Un memo vinculado al tramo lo mantiene vivo.
  qda_note_save("nota del tramo", targets = list(list(type = "selection", guid = doble$selection_guid[1])))
  qda_coding_remove(doble$coding_guid[2])
  vivo <- DBI::dbGetQuery(qda_project_con(), "SELECT deleted_at FROM selection WHERE guid = ?",
                          params = list(doble$selection_guid[1]))$deleted_at
  expect_true(is.na(vivo))
  uno <- seg[seg$source_name == "E01.txt" & seg$start == 168, ]
  qda_coding_remove(uno$coding_guid)
  borrado <- DBI::dbGetQuery(qda_project_con(), "SELECT deleted_at FROM selection WHERE guid = ?",
                             params = list(uno$selection_guid))$deleted_at
  expect_false(is.na(borrado))
  expect_error(qda_coding_remove(uno$coding_guid), class = "E_NOT_FOUND")
})

test_that("selection.update cambia l\u00edmites y valida", {
  local_ref_project()
  seg <- qda_segments()
  s <- seg[seg$source_name == "E01.txt" & seg$start == 168, ]
  r <- qda_selection_update(s$selection_guid, 168, 241)
  expect_equal(r$end, 241L)
  expect_equal(qda_segments()$text[qda_segments()$selection_guid == s$selection_guid],
               "Me olvidaba de la pastilla de la noche porque llegaba cansada del trabajo")
  expect_error(qda_selection_update(s$selection_guid, 0, 1e6), class = "E_INVALID_RANGE")
  otro <- seg[seg$source_name == "E01.txt" & seg$start == 243, ]
  expect_error(qda_selection_update(s$selection_guid, otro$start, otro$end), class = "E_CONFLICT")
})
