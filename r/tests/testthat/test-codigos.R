test_that("el libro de c\u00f3digos de referencia queda con su jerarqu\u00eda", {
  local_ref_project()
  cd <- qda_codes()
  book <- read_ref("libro_de_codigos.csv")
  expect_equal(nrow(cd), nrow(book))
  for (i in seq_len(nrow(book))) {
    row <- cd[cd$name == book$codigo[i], ]
    parent <- if (is.na(book$padre[i])) NA_character_ else cd$guid[cd$name == book$padre[i]]
    expect_identical(row$parent_guid, parent)
    expect_identical(row$color, book$color[i])
  }
  expect_equal(cd$path[cd$name == "Trato que aleja"], "Relaci\u00f3n con el equipo de salud > Trato que aleja")
  tree <- qda_codes(tree = TRUE)
  expect_equal(vapply(tree, `[[`, "", "name"), c("Barreras", "Facilitadores", "Relaci\u00f3n con el equipo de salud", "Emociones"))
  expect_length(tree[[1]]$children, 5)
})

test_that("crear, editar y validar c\u00f3digos", {
  local_empty_project()
  a <- qda_code_add("A", color = "#112233", description = "uno")
  expect_equal(a$position, 0L)
  b <- qda_code_add("B")
  expect_equal(b$position, 1L)
  expect_error(qda_code_add("A"), class = "E_CONFLICT")
  hijo <- qda_code_add("A", parent_guid = b$guid)
  expect_equal(hijo$parent_guid, b$guid)
  expect_error(qda_code_add("C", color = "rojo"), class = "E_VALIDATION")
  expect_error(qda_code_add("C", parent_guid = "00000000-0000-4000-8000-000000000999"), class = "E_NOT_FOUND")
  e <- qda_code_update(a$guid, list(name = "A2", description = NULL, color = NULL, is_codable = FALSE, status = "candidate"))
  expect_equal(e$name, "A2")
  expect_null(e$description)
  expect_null(e$color)
  expect_false(e$is_codable)
  expect_equal(e$status, "candidate")
  expect_error(qda_code_update(a$guid, list(name = "B")), class = "E_CONFLICT")
  expect_error(qda_code_update(a$guid, list(otro = 1)), class = "E_VALIDATION")
  # GUID propuesto: idempotente.
  g <- "0a0a0a0a-0000-4000-8000-000000000001"
  r1 <- qda_code_add("D", guid = g)
  rev <- qda_project()$revision
  r2 <- qda_code_add("D", guid = g)
  expect_equal(r2$guid, g)
  expect_equal(qda_project()$revision, rev)
  expect_error(qda_code_add("E", guid = g), class = "E_CONFLICT")
})

test_that("mover rechaza ciclos y nombres repetidos y renumera", {
  local_empty_project()
  a <- qda_code_add("A"); b <- qda_code_add("B", parent_guid = a$guid); c <- qda_code_add("C", parent_guid = b$guid)
  expect_error(qda_code_move(a$guid, c$guid, 0), class = "E_CONFLICT")
  expect_error(qda_code_move(a$guid, a$guid, 0), class = "E_CONFLICT")
  qda_code_add("C", parent_guid = a$guid)
  expect_error(qda_code_move(c$guid, a$guid, 0), class = "E_CONFLICT")
  z <- qda_code_add("Z")
  tree <- qda_code_move(z$guid, NULL, 0)
  expect_equal(vapply(tree, `[[`, "", "name"), c("Z", "A"))
  expect_equal(vapply(tree, `[[`, 0L, "position"), c(0L, 1L))
  qda_code_move(c$guid, NULL, 99)
  cd <- qda_codes()
  expect_equal(cd$position[cd$guid == c$guid], 2L)
  expect_equal(sort(cd$position[is.na(cd$parent_guid)]), 0:2)
})

test_that("fusionar traslada codificaciones, subc\u00f3digos y elimina duplicados", {
  local_ref_project()
  rutinas <- code_guid("Rutinas y recordatorios"); olvido <- code_guid("Olvido")
  n_rut <- sum(qda_segments()$code_guid == rutinas)
  n_olv <- sum(qda_segments()$code_guid == olvido)
  # E04 264-329 tiene ambos códigos: esa codificación duplicada se borra.
  moved <- qda_code_merge(rutinas, olvido)
  expect_equal(moved, n_rut - 1L)
  seg <- qda_segments()
  expect_equal(sum(seg$code_guid == olvido), n_olv + n_rut - 1L)
  expect_false(rutinas %in% qda_codes()$guid)
  expect_equal(nrow(seg), 25L)
  # Subcódigos pasan al destino.
  qda_code_merge(code_guid("Facilitadores"), code_guid("Barreras"))
  cd <- qda_codes()
  expect_equal(cd$parent_guid[cd$name == "Apoyo familiar"], code_guid("Barreras"))
  expect_error(qda_code_merge(olvido, olvido), class = "E_VALIDATION")
  expect_error(qda_code_merge(code_guid("Barreras"), olvido), class = "E_CONFLICT")
})

test_that("borrar un c\u00f3digo borra sus codificaciones y los tramos hu\u00e9rfanos", {
  local_ref_project()
  expect_error(qda_code_delete(code_guid("Barreras")), class = "E_CONFLICT")
  emo <- code_guid("Emociones")
  n <- qda_code_delete(emo)
  expect_equal(n, 7L)
  expect_equal(nrow(qda_segments()), 19L)
  vivos <- DBI::dbGetQuery(qda_project_con(), "SELECT count(*) AS n FROM selection WHERE deleted_at IS NULL")$n
  expect_equal(vivos, 18L)  # 25 tramos menos 7 que solo tenían Emociones
  expect_error(qda_code_delete(emo), class = "E_NOT_FOUND")
})
