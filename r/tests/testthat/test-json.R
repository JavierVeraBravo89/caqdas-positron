plain_json <- function(x) as.character(jsonlite::toJSON(x, auto_unbox = TRUE, null = "null", na = "null",
                                                         digits = NA, pretty = FALSE))
fast_json <- function(x) as.character(jsonlite::toJSON(codifica:::fast_records(x, 1L), auto_unbox = TRUE, null = "null",
                                                        na = "null", digits = NA, pretty = FALSE, json_verbatim = TRUE))

test_that("la vía rápida de registros da el mismo JSON byte a byte", {
  casos <- list(
    list(list(a = 1L, b = "x", c = NULL, d = TRUE), list(a = 2.5, b = NA, c = NULL, d = FALSE)),
    list(list(a = 1L, b = list(1, 2)), list(a = 2L, b = list())),          # anidado: queda como estaba
    list(list(a = 1L, b = "x"), list(b = "y", a = 2L)),                    # otro orden de claves
    list(list(a = TRUE), list(a = "s")),                                   # tipos mezclados
    list(list(a = "ñandú \U0001F642 \"comillas\" \\ barra\n"), list(a = "")),
    list(list(x = 1e-20, y = 123456789.123), list(x = NaN, y = -Inf)),
    list(list(a = NA_character_, b = NA_integer_), list(a = NA_character_, b = NA_integer_)),
    list(a = list(list(k = 1L), list(k = 2L)), b = list(), c = list(list(z = "q")))
  )
  for (x in casos) expect_identical(fast_json(x), plain_json(x))
  expect_identical(codifica:::to_json(list(1, 2)), plain_json(list(1, 2)))
})

test_that("las respuestas grabadas se serializan igual por la vía rápida", {
  repo <- testthat::test_path("..", "..", "..", "contract", "recorded")
  skip_if_not(dir.exists(repo), "fuera del repositorio")
  for (f in list.files(repo, full.names = TRUE, recursive = TRUE)) {
    x <- jsonlite::fromJSON(f, simplifyVector = FALSE)$response
    expect_identical(fast_json(x), plain_json(x), info = basename(f))
  }
})
