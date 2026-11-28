# Tarea de referencia de la rúbrica, hecha desde R (el panel llega en la fase 2).
test_that("tarea de referencia completa", {
  f <- withr::local_tempfile(fileext = ".qda")
  # 1. Crear un proyecto e importar las cinco fuentes.
  qda_create(f, "Tarea de referencia", "Javier")
  withr::defer(qda_close())
  fuentes <- read_ref("fuentes.csv")$fuente
  r <- qda_import_text(ref_file("fuentes", fuentes))
  expect_equal(nrow(r$imported), 5L)
  # 2. Libro de códigos con jerarquía.
  book <- read_ref("libro_de_codigos.csv")
  g <- character()
  for (i in seq_len(nrow(book)))
    g[book$codigo[i]] <- qda_code_add(book$codigo[i], if (is.na(book$padre[i])) NULL else g[[book$padre[i]]],
                                      book$color[i], book$descripcion[i])$guid
  # 3. Codificar E01 completa (7 codificaciones).
  ref <- read_ref("codificacion_de_referencia.csv")
  e01 <- ref[ref$fuente == "E01.txt", ]
  for (i in seq_len(nrow(e01))) qda_coding_add(source_guid("E01.txt"), e01$inicio[i], e01$fin[i], g[[e01$codigo[i]]])
  expect_equal(nrow(qda_segments()), 7L)
  # 4. Renombrar «Costo» y moverlo bajo «Acceso».
  qda_code_update(g[["Costo"]], list(name = "Costo de bolsillo"))
  qda_code_move(g[["Costo"]], g[["Acceso"]], 0)
  cd <- qda_codes()
  expect_equal(cd$path[cd$guid == g[["Costo"]]], "Barreras > Acceso > Costo de bolsillo")
  # 5. Memo vinculado a «Trato que aleja».
  qda_note_save("Revisar en E02 y E04.", targets = list(list(type = "code", guid = g[["Trato que aleja"]])))
  expect_length(qda_notes(g[["Trato que aleja"]]), 1)
  # 6. Segmentos de «Emociones» y abrir uno en su documento.
  emo <- qda_segments(code_guids = g[["Emociones"]])
  expect_equal(nrow(emo), 1L)
  src <- qda_source(emo$source_guid[1])
  expect_identical(qda_span_text(src$text, emo$start[1], emo$end[1]), "Eso me dio confianza")
  # 7. Tabla de segmentos en la consola y conteo por código.
  env <- new.env()
  qda_sync(f, envir = env)
  conteo <- table(env$segmentos$code_name)
  expect_equal(sum(conteo), 7L)
  expect_equal(conteo[["Costo de bolsillo"]], 1L)
})
