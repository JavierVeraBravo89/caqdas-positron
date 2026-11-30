# Análisis (contrato 0.2, etapa A).



test_that("frecuencias: sumar subcódigos, filtros y agrupación", {
  x <- local_cases()
  ref <- read_ref("codificacion_de_referencia.csv")
  f <- qda_frequencies()
  expect_equal(nrow(f), 13L)
  expect_equal(f$n_codings[f$code_name == "Olvido"], sum(ref$codigo == "Olvido"))
  barreras <- c("Barreras", "Olvido", "Costo", "Acceso", "Efectos adversos", "Ausencia de síntomas")
  expect_equal(f$n_codings[f$code_name == "Barreras"], sum(ref$codigo %in% barreras))
  f0 <- qda_frequencies(filter = list(code_guids = code_guid("Barreras"), include_descendants = FALSE))
  expect_equal(f0$n_codings, sum(ref$codigo == "Barreras"))
  expect_equal(attr(f0, "r_call"), sprintf(
    'codifica::qda_frequencies(p, filter = list(code_guids = "%s", include_descendants = FALSE))', code_guid("Barreras")))
  ol <- ref[ref$codigo == "Olvido", ]
  expect_equal(f$n_codepoints[f$code_name == "Olvido"], sum(ol$fin - ol$inicio))
  expect_equal(f$n_cases[f$code_name == "Olvido"], length(unique(ol$fuente[ol$fuente != "X01-caracteres.txt"])))
  g <- qda_frequencies(group_by = "source")
  e01 <- g[g$group_label == "E01.txt" & g$code_name == "Emociones", ]
  expect_equal(e01$n_codings, sum(ref$fuente == "E01.txt" & ref$codigo == "Emociones"))
  s <- qda_frequencies(group_by = "variable", variable_guid = x$sexo)
  expect_setequal(unique(s$group_key), c("F", "M", if (any(ref$fuente == "X01-caracteres.txt")) "NA"))
  expect_error(qda_frequencies(group_by = "variable"), class = "E_VALIDATION")
  fl <- qda_frequencies(filter = list(variable = list(variable_guid = x$sexo, values = list("F"))))
  expect_equal(fl$n_codings[fl$code_name == "Emociones"],
               sum(ref$codigo == "Emociones" & ref$fuente %in% c("E01.txt", "E03.txt")))
  fc <- qda_frequencies(filter = list(case_guids = x$cases[["P02"]]))
  expect_equal(sum(fc$n_codings[fc$code_name %in% c("Barreras", "Facilitadores", "Relación con el equipo de salud",
                                                    "Emociones")]), sum(ref$fuente == "E02.txt"))
  expect_equal(qda_frequencies(filter = list(users = "nadie"))$n_codings, rep(0L, 13))
  r <- rpc("analysis.frequencies", list(group_by = "case"))
  expect_length(qda_validate_result("analysis.frequencies", r$result), 0)
  expect_error(qda_frequencies(filter = list(code_guids = "ffffffff-ffff-4fff-8fff-ffffffffffff")), class = "E_NOT_FOUND")
})

test_that("coocurrencia por superposici\u00f3n, cercan\u00eda, fuente y caso", {
  local_empty_project()
  d <- withr::local_tempdir()
  writeLines(c(strrep("a", 400), strrep("b", 400)), file.path(d, "t1.txt"))
  writeLines(strrep("c", 300), file.path(d, "t2.txt"))
  qda_import_text(file.path(d, c("t1.txt", "t2.txt")))
  s1 <- source_guid("t1.txt"); s2 <- source_guid("t2.txt")
  a <- qda_code_add("A")$guid; b <- qda_code_add("B")$guid; hijo <- qda_code_add("A1", parent_guid = a)$guid
  qda_coding_add(s1, 0, 100, a)
  qda_coding_add(s1, 50, 150, b)
  qda_coding_add(s1, 90, 120, b)
  qda_coding_add(s1, 300, 350, a)
  qda_coding_add(s1, 400, 420, b)
  qda_coding_add(s2, 0, 10, hijo)
  co <- qda_cooccurrence(filter = list(code_guids = c(a, b)), include_pairs = TRUE)
  expect_equal(co$n, 2L)
  # Tramos que participan: 1 de A y 2 de B, sobre 3 de A (con el subc\u00f3digo) y 3 de B.
  expect_equal(co$jaccard, round(3 / 6, 4))
  expect_equal(nrow(co$selection_pairs[[1]]), 2L)
  pr <- qda_cooccurrence(filter = list(code_guids = c(a, b)), mode = "proximity", distance = 50)
  expect_equal(pr$n, 3L)
  ss <- qda_cooccurrence(filter = list(code_guids = c(a, b)), mode = "same_source")
  expect_equal(ss$n, 1L)
  expect_equal(ss$jaccard, 0.5)
  sin <- qda_cooccurrence(filter = list(code_guids = c(a, b), include_descendants = FALSE), mode = "same_source")
  expect_equal(sin$jaccard, 1)
  # Padre e hijo no se cruzan.
  all <- qda_cooccurrence(mode = "same_source")
  expect_false(any(all$code_a_name %in% c("A", "A1") & all$code_b_name %in% c("A", "A1")))
  expect_true(all(all$code_a < all$code_b))
  c1 <- qda_case_save("C1")$guid
  qda_case_assign(c1, c(s1, s2))
  sc <- qda_cooccurrence(mode = "same_case")
  expect_equal(nrow(sc), 2L)
  expect_equal(sc$n, c(1L, 1L))
  r <- rpc("analysis.cooccurrence", list(mode = "proximity", distance = 50L, include_pairs = TRUE))
  expect_length(qda_validate_result("analysis.cooccurrence", r$result), 0)
  expect_equal(r$result$r_call, "codifica::qda_cooccurrence(p, mode = \"proximity\", distance = 50, include_pairs = TRUE)")
  expect_error(qda_cooccurrence(mode = "otro"), class = "E_VALIDATION")
})

test_that("matriz con ceros y porcentajes", {
  x <- local_cases()
  m <- qda_matrix(columns = "case")
  expect_equal(nrow(m), 13L * 4L)
  ref <- read_ref("codificacion_de_referencia.csv")
  e <- m[m$code_name == "Emociones" & m$column_label == "P04", ]
  expect_equal(e$n_codings, sum(ref$codigo == "Emociones" & ref$fuente == "E04.txt"))
  row <- m[m$code_name == "Emociones", ]
  expect_equal(sum(row$pct_row), 100, tolerance = 0.05)
  v <- qda_matrix(columns = "variable", variable_guid = x$edad)
  expect_equal(unique(v$column_label)[1:4], c("45", "52", "64", "71"))
  s <- qda_matrix(columns = "source")
  expect_equal(length(unique(s$column_key)), 5L)
  u <- qda_matrix(columns = "user")
  expect_equal(unique(u$column_label), "Referencia")
  for (cols in c("source", "case", "user")) {
    r <- rpc("analysis.matrix", list(columns = cols))
    expect_length(qda_validate_result("analysis.matrix", r$result), 0)
  }
  r <- rpc("analysis.matrix", list(columns = "variable"))
  expect_equal(r$error$data$code, "E_VALIDATION")
})

test_that("red de códigos", {
  x <- local_cases()
  n <- qda_network()
  expect_equal(nrow(n$nodes), 13L)
  h <- n$edges[n$edges$kind == "hierarchy", ]
  expect_equal(nrow(h), sum(!is.na(qda_codes()$parent_guid)))
  co <- qda_cooccurrence()
  expect_equal(sum(n$edges$kind == "cooccurrence"), nrow(co))
  n2 <- qda_network(include = "cooccurrence", min_weight = 2)
  expect_true(all(n2$edges$weight >= 2))
  expect_true(all(n2$edges$kind == "cooccurrence"))
  sub <- qda_network(filter = list(code_guids = code_guid("Olvido")))
  expect_true(is.na(sub$nodes$parent_id))
  r <- rpc("analysis.network", list(include = list("hierarchy", "relation")))
  expect_length(qda_validate_result("analysis.network", r$result), 0)
})

test_that("frecuencia de palabras", {
  x <- local_cases()
  w <- qda_words(top = 0)
  expect_false(any(w$word %in% c("que", "de", "la")))
  expect_true(all(nchar(w$word) >= 3))
  expect_equal(attr(w, "n_tokens"), sum(w$n))
  expect_true(all(diff(w$n) <= 0))
  expect_lte(nrow(qda_words(top = 5)), 5L)
  wn <- qda_words(stopwords = "none", min_length = 1, top = 0)
  expect_true("de" %in% wn$word)
  we <- qda_words(extra_stopwords = c("pastilla", "Presión"), top = 0)
  expect_false(any(c("pastilla", "presión") %in% we$word))
  emo <- qda_words(scope = "codings", filter = list(code_guids = code_guid("Emociones")), stopwords = "none",
                   min_length = 1, top = 0)
  seg <- qda_segments(code_guids = code_guid("Emociones"))
  expect_true("confianza" %in% emo$word)
  expect_lte(attr(emo, "n_tokens"), sum(lengths(strsplit(seg$text, "\\s+"))))
  wc <- qda_words(filter = list(case_guids = x$cases[["P01"]]), top = 0)
  expect_true(all(wc$n_sources == 1L))
  r <- rpc("analysis.words", list(scope = "codings", top = 3L))
  expect_length(qda_validate_result("analysis.words", r$result), 0)
  expect_length(r$result$words, 3)
})

test_that("exportar a CSV y Excel", {
  x <- local_cases()
  d <- withr::local_tempdir()
  f <- qda_export(method = "analysis.frequencies", params = list(group_by = "case"), path = file.path(d, "f.csv"))
  raw <- readBin(f, "raw", 3)
  expect_identical(raw, as.raw(c(0xEF, 0xBB, 0xBF)))
  t <- utils::read.csv(f, fileEncoding = "UTF-8-BOM", stringsAsFactors = FALSE)
  expect_true(all(c("code_path", "group_label", "n_codings") %in% names(t)))
  f <- qda_export(method = "analysis.matrix", params = list(columns = "case"), path = file.path(d, "m.csv"))
  t <- utils::read.csv(f, fileEncoding = "UTF-8-BOM", check.names = FALSE)
  expect_equal(names(t), c("code_path", "P01", "P02", "P03", "P04"))
  f <- qda_export(method = "segments.query", params = list(), path = file.path(d, "s.csv"))
  expect_equal(nrow(utils::read.csv(f, fileEncoding = "UTF-8-BOM")), nrow(qda_segments()))
  f <- qda_export(method = "analysis.cooccurrence", params = list(), path = file.path(d, "c.csv"))
  expect_true(file.exists(f))
  f <- qda_export(method = "analysis.words", params = list(top = 5L), path = file.path(d, "w.csv"))
  expect_equal(nrow(utils::read.csv(f, fileEncoding = "UTF-8-BOM")), 5L)
  if (requireNamespace("writexl", quietly = TRUE) || requireNamespace("openxlsx", quietly = TRUE)) {
    f <- qda_export(method = "analysis.matrix", params = list(columns = "source"), path = file.path(d, "m.xlsx"),
                    format = "xlsx")
    expect_gt(file.size(f), 0)
  }
  expect_error(qda_export(method = "analysis.agreement", params = list(), path = file.path(d, "a.csv")),
               class = "E_VALIDATION")
  expect_error(qda_export(method = "analysis.matrix", params = list(), path = file.path(d, "a.csv")),
               class = "E_VALIDATION")
  expect_error(qda_export(method = "analysis.words", params = list(), path = file.path(d, "no", "a.csv")),
               class = "E_NOT_FOUND")
  r <- rpc("analysis.export", list(method = "analysis.words", params = list(top = 3L), path = file.path(d, "r.csv"),
                                   format = "csv"))
  expect_length(qda_validate_result("analysis.export", r$result), 0)
  expect_true(file.exists(r$result$path))
})

test_that("los análisis aceptan una ruta y no cambian la revisión", {
  x <- local_cases()
  path <- qda_project()$path
  rev <- qda_project()$revision
  f1 <- qda_frequencies()
  p <- qda_project()
  expect_equal(qda_frequencies(p), f1, ignore_attr = FALSE)
  qda_close()
  expect_equal(qda_frequencies(path)$n_codings, f1$n_codings)
  expect_equal(nrow(qda_cases(path)), 4L)
  qda_open(path, "Referencia")
  expect_equal(qda_project()$revision, rev)
})
