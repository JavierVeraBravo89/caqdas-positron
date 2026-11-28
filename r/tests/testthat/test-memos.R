test_that("crear, editar, vincular y borrar memos", {
  local_ref_project()
  trato <- code_guid("Trato que aleja")
  m <- qda_note_save("Aparece con consultas breves.", title = "Trato",
                     targets = list(list(type = "code", guid = trato)))
  expect_equal(m$targets[[1]], list(type = "code", guid = trato))
  expect_length(qda_notes(trato), 1)
  pg <- qda_project()$project_guid
  sel <- qda_segments()$selection_guid[1]
  cod <- qda_segments()$coding_guid[1]
  e <- qda_note_save("Texto nuevo", title = NULL, guid = m$guid,
                     targets = list(list(type = "project", guid = pg), list(type = "source", guid = source_guid("E01.txt")),
                                    list(type = "selection", guid = sel), list(type = "coding", guid = cod)))
  expect_equal(e$text, "Texto nuevo")
  expect_null(e$title)
  expect_length(e$targets, 4)
  expect_length(qda_notes(trato), 0)
  expect_length(qda_notes(pg), 1)
  # Editar sin targets conserva los vínculos.
  e2 <- qda_note_save("Otra vez", guid = m$guid)
  expect_length(e2$targets, 4)
  expect_error(qda_note_save("x", targets = list(list(type = "code", guid = "00000000-0000-4000-8000-000000000999"))),
               class = "E_NOT_FOUND")
  expect_error(qda_note_save("x", targets = list(list(type = "planeta", guid = trato))), class = "E_VALIDATION")
  qda_note_delete(m$guid)
  expect_length(qda_notes(), 0)
  expect_error(qda_note_delete(m$guid), class = "E_NOT_FOUND")
  expect_error(qda_note_save("x", guid = m$guid), class = "E_NOT_FOUND")
})
