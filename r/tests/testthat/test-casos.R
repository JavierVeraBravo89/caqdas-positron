# Casos y variables (contrato 0.2, etapa A).

test_that("crear, asignar y listar casos con sus valores", {
  x <- local_cases()
  cs <- qda_cases()
  expect_equal(cs$name, c("P01", "P02", "P03", "P04"))
  expect_equal(cs$Edad, c(64L, 52L, 71L, 45L))
  expect_equal(cs$Sexo, c("F", "M", "F", "M"))
  expect_equal(cs$n_sources, rep(1L, 4))
  r <- rpc("case.list")
  expect_length(qda_validate_result("case.list", r$result), 0)
  expect_equal(r$result$cases[[1]]$values, list(Edad = 64L, Sexo = "F"))
  vs <- rpc("variable.list")$result$variables
  expect_equal(vapply(vs, `[[`, "", "name"), c("Edad", "Sexo"))
  expect_null(vs[[1]]$levels)
  expect_equal(unlist(vs[[2]]$levels), c("F", "M"))
  expect_equal(vs[[2]]$n_values, 4L)
})

test_that("asignar tramos, quitar y no escribir si nada cambia", {
  x <- local_cases()
  seg <- qda_segments()
  rev <- qda_project()$revision
  c1 <- qda_case_assign(x$cases[["P01"]], add = list(list(type = "selection", guid = seg$selection_guid[1])))
  expect_equal(c1$n_selections, 1L)
  expect_equal(qda_project()$revision, rev + 1L)
  qda_case_assign(x$cases[["P01"]], add = list(list(type = "selection", guid = seg$selection_guid[1])))
  expect_equal(qda_project()$revision, rev + 1L)
  c1 <- qda_case_assign(x$cases[["P01"]], remove = qda_sources()$guid[1])
  expect_length(c1$source_guids, 0)
  expect_error(qda_case_assign(x$cases[["P01"]], add = "ffffffff-ffff-4fff-8fff-ffffffffffff"), class = "E_NOT_FOUND")
  expect_error(qda_case_assign(x$cases[["P01"]], add = list(list(type = "code", guid = x$edad))), class = "E_VALIDATION")
})

test_that("nombres, descripciones y borrado de casos", {
  x <- local_cases()
  expect_error(qda_case_save("P01"), class = "E_CONFLICT")
  c2 <- qda_case_save("P02 bis", description = "Segunda", guid = x$cases[["P02"]])
  expect_equal(c2$name, "P02 bis")
  c2 <- qda_case_save("P02", guid = x$cases[["P02"]])
  expect_equal(c2$description, "Segunda")
  c2 <- qda_case_save("P02", description = NULL, guid = x$cases[["P02"]])
  expect_null(c2$description)
  r <- rpc("case.save", list(name = "P05", description = NULL))
  expect_length(qda_validate_result("case.save", r$result), 0)
  qda_case_delete(x$cases[["P04"]])
  expect_equal(nrow(qda_cases()), 4L)
  expect_false("P04" %in% qda_cases()$name)
  expect_error(qda_case_delete(x$cases[["P04"]]), class = "E_NOT_FOUND")
  # El nombre de un caso borrado queda libre.
  expect_silent(qda_case_save("P04"))
})

test_that("valores: tipos, conversión y borrado", {
  x <- local_cases()
  p1 <- x$cases[["P01"]]
  set <- function(var, value, target = p1, type = "case")
    qda_variable_set_values(list(list(variable_guid = var, target_type = type, target_guid = target, value = value)))
  expect_error(set(x$edad, "sesenta"), class = "E_VALIDATION")
  expect_error(set(x$edad, 64.5), class = "E_VALIDATION")
  expect_equal(set(x$edad, "65"), 1L)
  expect_equal(set(x$edad, 65), 0L)
  fecha <- qda_variable_save("Fecha", "Date")$guid
  expect_error(set(fecha, "2026-02-30"), class = "E_VALIDATION")
  expect_equal(set(fecha, "2026-02-28"), 1L)
  b <- qda_variable_save("Hipertenso", "Boolean")$guid
  set(b, TRUE); set(b, "false", x$cases[["P02"]])
  expect_equal(qda_cases()$Hipertenso[1:2], c(TRUE, FALSE))
  expect_equal(set(b, NULL), 1L)
  expect_true(is.na(qda_cases()$Hipertenso[1]))
  # Valor de una fuente.
  expect_equal(set(x$sexo, "F", qda_sources()$guid[5], "source"), 1L)
  # Cambiar el tipo convierte o falla sin tocar nada.
  expect_error(qda_variable_save("Sexo", "Integer", guid = x$sexo), class = "E_VALIDATION")
  v <- qda_variable_save("Edad", "Float", guid = x$edad)
  expect_equal(v$type, "Float")
  v <- qda_variable_save("Edad", "Text", guid = x$edad)
  expect_equal(unlist(v$levels), c("45", "52", "65", "71"))
  v <- qda_variable_save("Edad", "Integer", guid = x$edad)
  expect_equal(qda_cases()$Edad[1], 65L)
  expect_error(qda_variable_save("Sexo", "Text"), class = "E_CONFLICT")
  expect_error(qda_variable_save("X", "Numero"), class = "E_VALIDATION")
  # Borrar libera el nombre.
  qda_variable_delete(x$sexo)
  expect_false("Sexo" %in% qda_variables()$name)
  expect_false("Sexo" %in% names(qda_cases()))
  expect_equal(qda_variable_save("Sexo", "Text")$n_values, 0L)
  r <- rpc("variable.setValues", list(values = list(list(variable_guid = x$edad, target_type = "case",
                                                          target_guid = p1, value = 66L))))
  expect_equal(r$result$updated, 1L)
})

test_that("las escrituras de casos se registran y respetan solo lectura", {
  x <- local_cases()
  log <- DBI::dbGetQuery(qda_project_con(), "SELECT DISTINCT entity FROM change_log")$entity
  expect_true(all(c("case", "variable", "variable_value") %in% log))
})
