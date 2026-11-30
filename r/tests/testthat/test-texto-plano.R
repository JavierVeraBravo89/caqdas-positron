dump_all <- function(f) {
  con <- DBI::dbConnect(RSQLite::SQLite(), f, flags = RSQLite::SQLITE_RO)
  withr::defer(DBI::dbDisconnect(con))
  tabs <- codifica:::export_tables(con)
  out <- lapply(tabs, function(t) codifica:::read_table_sorted(con, t))
  names(out) <- tabs
  out$user_version <- codifica:::schema_version(con)
  out
}

test_that("exportar a texto plano y reconstruir da lo mismo campo a campo", {
  f <- local_ref_project()
  # Más variedad: memo, codificación borrada, código sin color, campos nulos.
  qda_note_save("memo con \"comillas\", saltos\ny emojis \U0001F600", title = NULL,
                targets = list(list(type = "code", guid = code_guid("Emociones"))))
  qda_coding_remove(qda_segments()$coding_guid[1])
  qda_code_add("Sin color")
  d <- withr::local_tempdir()
  qda_export_text(d)
  expect_true(file.exists(file.path(d, "proyecto.json")))
  expect_length(list.files(file.path(d, "fuentes")), 5)
  x01 <- qda_source(source_guid("X01-caracteres.txt"))
  expect_identical(readBin(file.path(d, "fuentes", paste0(x01$guid, ".txt")), "raw", 1000),
                   charToRaw(enc2utf8(x01$text)))
  f2 <- withr::local_tempfile(fileext = ".qda")
  qda_restore_text(d, f2)
  a <- dump_all(f); b <- dump_all(f2)
  for (t in names(a)) expect_identical(b[[t]], a[[t]], info = t)
  # Exportar el reconstruido da archivos idénticos.
  qda_open(f2, "Referencia")
  d2 <- withr::local_tempdir()
  qda_export_text(d2)
  files <- list.files(d, recursive = TRUE)
  expect_identical(list.files(d2, recursive = TRUE), files)
  for (x in files) expect_identical(tools::md5sum(file.path(d2, x))[[1]], tools::md5sum(file.path(d, x))[[1]], info = x)
  expect_equal(nrow(qda_segments()), 25L)
})

test_that("la reconstrucci\u00f3n no pisa archivos existentes", {
  f <- local_ref_project()
  d <- withr::local_tempdir()
  qda_export_text(d)
  expect_error(qda_restore_text(d, f), class = "E_CONFLICT")
  expect_error(qda_restore_text(withr::local_tempdir(), tempfile()), class = "E_NOT_FOUND")
})
