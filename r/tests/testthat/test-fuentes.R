test_that("las cinco fuentes de referencia coinciden con fuentes.csv", {
  local_ref_project()
  esperado <- read_ref("fuentes.csv")
  s <- qda_sources()
  expect_equal(nrow(s), 5L)
  for (i in seq_len(nrow(esperado))) {
    g <- source_guid(esperado$fuente[i])
    src <- qda_source(g)
    expect_equal(src$n_codepoints, esperado$puntos_de_codigo[i], info = esperado$fuente[i])
    expect_equal(src$sha256, esperado$sha256[i], info = esperado$fuente[i])
    expect_equal(length(charToRaw(enc2utf8(src$text))), esperado$bytes_utf8[i])
    # Unidades UTF-16: los puntos de código fuera del plano básico cuentan dos.
    cp <- utf8ToInt(src$text)
    expect_equal(length(cp) + sum(cp > 0xFFFF), esperado$unidades_utf16[i], info = esperado$fuente[i])
  }
})

test_that("la importaci\u00f3n normaliza a LF, quita el BOM y guarda el original", {
  local_empty_project()
  f <- withr::local_tempfile(fileext = ".txt")
  bytes <- c(as.raw(c(0xef, 0xbb, 0xbf)), charToRaw("l\u00ednea uno\r\nl\u00ednea dos\rfin"))
  writeBin(bytes, f)
  r <- qda_import_text(f, names = "bom")
  expect_equal(nrow(r$imported), 1L)
  src <- qda_source(r$imported$guid)
  expect_identical(src$text, "l\u00ednea uno\nl\u00ednea dos\nfin")
  expect_equal(src$n_codepoints, nchar("l\u00ednea uno\nl\u00ednea dos\nfin"))
  expect_equal(src$sha256, as.character(unclass(as.character(openssl::sha256(charToRaw(enc2utf8(src$text)))))))
  # Desde el esquema 4 el original se guarda comprimido.
  g <- DBI::dbGetQuery(qda_project_con(), "SELECT guid, original_compression FROM source")
  expect_identical(g$original_compression, "gzip")
  expect_identical(codifica:::source_original(qda_project_con(), g$guid), bytes)
})

test_that("la importaci\u00f3n omite con motivo lo inv\u00e1lido, lo repetido y lo inexistente", {
  local_empty_project()
  ok <- withr::local_tempfile(fileext = ".txt"); writeLines("hola", ok)
  copia <- withr::local_tempfile(fileext = ".md"); writeLines("hola", copia)
  latin1 <- withr::local_tempfile(fileext = ".txt"); writeBin(as.raw(c(0x63, 0x61, 0x66, 0xe9)), latin1)
  pdf <- withr::local_tempfile(fileext = ".xyz"); writeLines("x", pdf)
  r <- qda_import_text(c(ok, copia, latin1, pdf, "/no/existe.txt"))
  expect_equal(nrow(r$imported), 1L)
  expect_equal(nrow(r$skipped), 4L)
  expect_match(r$skipped$reason[r$skipped$path == copia], "repetida")
  expect_match(r$skipped$reason[r$skipped$path == latin1], "UTF-8")
  expect_match(r$skipped$reason[r$skipped$path == pdf], "formato")
  r2 <- qda_import_text(ok)
  expect_match(r2$skipped$reason, "ya importada")
  expect_equal(qda_project()$revision, 1L)
})

test_that("el texto de una fuente es inmutable", {
  local_ref_project()
  expect_error(DBI::dbExecute(qda_project_con(), "UPDATE source SET plain_text = 'x'"), "inmutable")
})
