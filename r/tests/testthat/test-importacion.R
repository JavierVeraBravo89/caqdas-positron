fixture <- function(name) testthat::test_path("fixtures", name)

skip_if_no_pandoc <- function() skip_if(is.null(codifica:::find_pandoc()), "sin Pandoc")

local_pdf <- function(lines, env = parent.frame()) {
  f <- withr::local_tempfile(fileext = ".pdf", .local_envir = env)
  grDevices::pdf(f, width = 6, height = 4)
  for (pg in lines) {
    graphics::plot.new()
    if (length(pg) && nzchar(pg)) graphics::text(0.5, 0.5, pg)
  }
  grDevices::dev.off()
  f
}

test_that("el formato se deduce de la extensi\u00f3n o se fuerza", {
  rf <- codifica:::resolve_format
  expect_equal(rf("a.DOCX"), "docx")
  expect_equal(rf("a.htm"), "html")
  expect_equal(rf("sin_extension"), "txt")
  expect_null(rf("a.xyz"))
  expect_equal(rf("a.xyz", "txt"), "txt")
  expect_error(rf("a.txt", "doc"), class = "E_VALIDATION")
})

test_that("Word, ODT, RTF y HTML se convierten con Pandoc", {
  skip_if_no_pandoc()
  local_empty_project()
  for (ext in c("docx", "odt", "rtf", "html")) {
    pv <- qda_import_preview(fixture(paste0("entrevista.", ext)))
    expect_equal(pv$format, ext)
    expect_match(pv$text_head, "\u00bfC\u00f3mo toma sus remedios?", fixed = TRUE, info = ext)
    expect_match(pv$text_head, "pastilla de la noche", fixed = TRUE, info = ext)
    expect_false(grepl("\r", pv$text_head, fixed = TRUE))
    expect_false(grepl("**", pv$text_head, fixed = TRUE))
    expect_false(grepl("---", pv$text_head, fixed = TRUE))
    expect_match(pv$text_head, "Metformina", fixed = TRUE)
  }
  r <- qda_import_text(fixture(c("entrevista.docx", "entrevista.docx")), names = c("E05", "E05 copia"))
  expect_equal(nrow(r$imported), 1L)
  expect_match(r$skipped$reason, "repetida")
  src <- qda_source(r$imported$guid)
  expect_equal(src$n_codepoints, nchar(src$text))
  row <- DBI::dbGetQuery(qda_project_con(), "SELECT guid, original_format FROM source")
  expect_equal(row$original_format, "docx")
  expect_identical(codifica:::source_original(qda_project_con(), row$guid), readBin(fixture("entrevista.docx"), "raw", 1e6))
})

test_that("sin Pandoc la respuesta es E_MISSING_DEPENDENCY y no se escribe nada", {
  local_empty_project()
  withr::local_options(codifica.pandoc = NULL)
  withr::local_envvar(QDA_PANDOC = "", RSTUDIO_PANDOC = "", QUARTO_PATH = "", PATH = "")
  st <- codifica:::.qda
  st$pandoc <- NULL
  withr::defer(st$pandoc <- NULL)
  local_mocked_bindings(pandoc_candidates = function() character(), .package = "codifica")
  txt <- withr::local_tempfile(fileext = ".txt"); writeLines("hola", txt)
  e <- tryCatch(qda_import_text(c(txt, fixture("entrevista.docx"))), error = identity)
  expect_s3_class(e, "E_MISSING_DEPENDENCY")
  expect_equal(e$details$dependency, "Pandoc")
  expect_match(e$details$install, "Quarto")
  expect_equal(nrow(qda_sources()), 0L)
  r <- rpc("source.importPreview", list(path = fixture("entrevista.rtf")))
  expect_equal(r$error$code, -32012L)
  expect_equal(r$error$data$code, "E_MISSING_DEPENDENCY")
})

test_that("Pandoc se busca en el Quarto que trae Positron", {
  root <- withr::local_tempdir()
  exe <- if (.Platform$OS.type == "windows") "pandoc.exe" else "pandoc"
  dir.create(file.path(root, "bin", "tools", "x86_64"), recursive = TRUE)
  file.create(file.path(root, "bin", "tools", "x86_64", exe))
  withr::local_envvar(QUARTO_PATH = file.path(root, "bin", "quarto"))
  expect_true(file.path(root, "bin", "tools", "x86_64", exe) %in% codifica:::pandoc_candidates())
})

test_that("PDF con texto se importa; sin texto es E_EMPTY_IMPORT", {
  skip_if_not_installed("pdftools")
  local_empty_project()
  f <- local_pdf(c("Primera pagina de la entrevista", "", "Tercera pagina"))
  pv <- qda_import_preview(f)
  expect_equal(pv$format, "pdf")
  expect_match(pv$text_head, "Primera pagina de la entrevista\n\nTercera pagina", fixed = TRUE)
  expect_match(unlist(pv$warnings), "1 de 3 p\u00e1ginas")
  vacio <- local_pdf(c("", ""))
  expect_error(qda_import_preview(vacio), class = "E_EMPTY_IMPORT")
  r <- rpc("source.importPreview", list(path = vacio))
  expect_equal(r$error$code, -32011L)
  imp <- qda_import_text(c(f, vacio))
  expect_equal(nrow(imp$imported), 1L)
  expect_match(imp$skipped$reason, "capa de texto")
  expect_match(imp$warnings$message, "p\u00e1ginas")
})

test_that("sin pdftools la respuesta es E_MISSING_DEPENDENCY", {
  local_empty_project()
  withr::local_options(codifica.has_pkg = function(p) p != "pdftools")
  f <- withr::local_tempfile(fileext = ".pdf"); writeLines("x", f)
  e <- tryCatch(qda_import_text(f), error = identity)
  expect_s3_class(e, "E_MISSING_DEPENDENCY")
  expect_match(e$details$install, "pdftools")
})

test_that("SRT y VTT quedan como una intervenci\u00f3n por p\u00e1rrafo", {
  local_empty_project()
  srt <- qda_import_preview(fixture("entrevista.srt"))
  expect_identical(srt$text_head, "\u00bfC\u00f3mo toma sus remedios?\n\nLos tomo en la ma\u00f1ana, con el desayuno.")
  expect_match(unlist(srt$warnings), "marcas de tiempo")
  vtt <- qda_import_preview(fixture("entrevista.vtt"))
  expect_identical(vtt$text_head, paste0("Entrevistadora: \u00bfC\u00f3mo toma sus remedios?\n\n",
                                         "Participante: Los tomo en la ma\u00f1ana & con el desayuno."))
})

test_that("un archivo de formato desconocido es E_UNSUPPORTED_FORMAT en la vista previa", {
  local_empty_project()
  f <- withr::local_tempfile(fileext = ".xyz"); writeLines("x", f)
  expect_error(qda_import_preview(f), class = "E_UNSUPPORTED_FORMAT")
  expect_error(qda_import_preview("/no/existe.docx"), class = "E_NOT_FOUND")
  r <- rpc("source.importPreview", list(path = f))
  expect_equal(r$error$code, -32010L)
  # Un .pdf que no es PDF tampoco se puede leer.
  skip_if_not_installed("pdftools")
  g <- withr::local_tempfile(fileext = ".pdf"); writeLines("no soy un pdf", g)
  expect_error(qda_import_preview(g), class = "E_UNSUPPORTED_FORMAT")
})

test_that("case_guid deja las fuentes como miembros del caso", {
  local_empty_project()
  con <- qda_project_con()
  cg <- "00000000-0000-4000-8000-0000000000c1"
  DBI::dbExecute(con, "INSERT INTO \"case\" (guid, name, created_by, created_at, modified_by, modified_at)
                       SELECT ?, 'P01', guid, '2026-01-01T00:00:00Z', guid, '2026-01-01T00:00:00Z' FROM user LIMIT 1",
                 params = list(cg))
  f <- withr::local_tempfile(fileext = ".txt"); writeLines("texto del caso", f)
  r <- rpc("source.import", list(paths = list(f), case_guid = cg))
  expect_null(r$error)
  expect_length(qda_validate_result("source.import", r$result), 0)
  s <- r$result$report$imported[[1]]
  expect_equal(unlist(s$case_guids), cg)
  expect_equal(s$original_format, "txt")
  m <- DBI::dbGetQuery(con, "SELECT * FROM case_member")
  expect_equal(m$target_guid, s$guid)
  r2 <- rpc("source.import", list(paths = list(f), case_guid = "00000000-0000-4000-8000-0000000000c2"))
  expect_equal(r2$error$data$code, "E_NOT_FOUND")
  # source.list informa formato y casos.
  l <- rpc("source.list")
  expect_length(qda_validate_result("source.list", l$result), 0)
  expect_equal(unlist(l$result$sources[[1]]$case_guids), cg)
})

# Planillas -----------------------------------------------------------------

encuesta <- function(env = parent.frame()) {
  f <- withr::local_tempfile(fileext = ".csv", .local_envir = env)
  writeBin(c(as.raw(c(0xef, 0xbb, 0xbf)), charToRaw(enc2utf8(paste0(
    "id;edad;sexo;fumador;fecha;peso;respuesta;comentario\r\n",
    "P01;34;F;s\u00ed;2026-03-01;61,5;\"Me cuesta acordarme; uso alarma\";\r\n",
    "P02;51;M;no;02/03/2026;80;Lo tomo con el desayuno;\"Dice que \"\"siempre\"\"\"\r\n",
    ";;;;;;;\r\n",
    ";40;F;no;2026-03-03;55;sin id;\r\n",
    "P01;20;F;no;2026-03-04;50;repetido;\r\n",
    "P03;;F;;;;No s\u00e9;\r\n")))), f)
  f
}

test_that("table.preview propone tipos y muestra filas", {
  local_empty_project()
  pv <- qda_table_preview(encuesta())
  expect_equal(pv$sheet, "")
  expect_equal(pv$n_rows, 5L)
  types <- stats::setNames(vapply(pv$columns, `[[`, "", "inferred_type"), vapply(pv$columns, `[[`, "", "name"))
  expect_equal(unname(types[c("id", "edad", "sexo", "fumador", "fecha", "peso", "respuesta")]),
               c("Text", "Integer", "Text", "Boolean", "Date", "Float", "Text"))
  edad <- pv$columns[[2]]
  expect_equal(edad$n_missing, 1L)
  expect_equal(pv$rows[[1]][[7]], "Me cuesta acordarme; uso alarma")
  expect_null(pv$rows[[1]][[8]])
  r <- rpc("table.preview", list(path = encuesta()))
  expect_length(qda_validate_result("table.preview", r$result), 0)
})

test_that("table.preview lee Excel con hojas", {
  skip_if_not_installed("readxl")
  skip_if_not_installed("writexl")
  local_empty_project()
  f <- withr::local_tempfile(fileext = ".xlsx")
  writexl::write_xlsx(list(
    portada = data.frame(x = 1),
    datos = data.frame(id = c("A", "B"), n = c(1, 2.5), dia = as.Date(c("2026-01-02", "2026-01-03")),
                       ok = c(TRUE, FALSE), texto = c("uno", "dos \u00f1"))), f)
  pv <- qda_table_preview(f, "datos")
  expect_equal(unlist(pv$sheets), c("portada", "datos"))
  types <- vapply(pv$columns, `[[`, "", "inferred_type")
  expect_equal(types, c("Text", "Float", "Date", "Boolean", "Text"))
  expect_equal(pv$rows[[1]], list("A", "1", "2026-01-02", "TRUE", "uno"))
  expect_equal(qda_table_preview(f)$sheet, "portada")
  expect_error(qda_table_preview(f, "nada"), class = "E_NOT_FOUND")
  r <- rpc("table.import", list(spec = list(path = f, sheet = "datos", id_column = "id", text_columns = list("texto"),
                                           variable_columns = list(list(column = "n", type = "Float"),
                                                                   list(column = "dia", type = "Date"),
                                                                   list(column = "ok", type = "Boolean")),
                                           source_naming = "per_cell")))
  expect_null(r$error)
  expect_length(qda_validate_result("table.import", r$result), 0)
  expect_equal(r$result$report$cases_created, 2L)
  expect_equal(r$result$report$sources[[2]]$name, "B \u2013 texto")
  expect_equal(r$result$report$sources[[2]]$original_format, "table-xlsx")
})

test_that("table.import crea casos, fuentes y variables, y reimportar no duplica", {
  local_empty_project()
  con <- qda_project_con()
  f <- encuesta()
  spec <- list(path = f, id_column = "id", text_columns = list("respuesta", "comentario"),
               variable_columns = list(list(column = "edad", type = "Integer"), list(column = "fumador", type = "Boolean"),
                                       list(column = "fecha", type = "Date"), list(column = "peso", type = "Float")),
               source_naming = "per_cell")
  r <- rpc("table.import", list(spec = spec))
  expect_null(r$error)
  expect_length(qda_validate_result("table.import", r$result), 0)
  rep <- r$result$report
  expect_equal(rep$cases_created, 3L)
  expect_equal(rep$cases_updated, 0L)
  expect_equal(vapply(rep$sources, `[[`, "", "name"),
               c("P01 \u2013 respuesta", "P02 \u2013 respuesta", "P02 \u2013 comentario", "P03 \u2013 respuesta"))
  expect_equal(vapply(rep$skipped_rows, `[[`, 0L, "row"), c(4L, 5L))
  expect_match(rep$skipped_rows[[2]]$reason, "repetido")
  expect_length(rep$variables, 4)
  vals <- DBI::dbGetQuery(con, "SELECT c.name AS caso, v.name AS var, vv.value FROM variable_value vv
                                JOIN variable v ON v.guid = vv.variable_guid JOIN \"case\" c ON c.guid = vv.target_guid
                                ORDER BY c.name, v.name")
  p01 <- vals[vals$caso == "P01", ]
  expect_equal(p01$value[match(c("edad", "fecha", "fumador", "peso"), p01$var)], c("34", "2026-03-01", "TRUE", "61.5"))
  expect_equal(vals$value[vals$caso == "P02" & vals$var == "fecha"], "2026-03-02")
  expect_false(any(vals$caso == "P03" & vals$var == "edad"))
  # Mismas fuentes como miembros de cada caso.
  m <- DBI::dbGetQuery(con, "SELECT c.name, count(*) AS n FROM case_member m JOIN \"case\" c ON c.guid = m.case_guid GROUP BY c.name ORDER BY c.name")
  expect_equal(m$n, c(1L, 2L, 1L))
  rev <- qda_project()$revision
  r2 <- rpc("table.import", list(spec = spec))
  expect_equal(r2$result$report$cases_updated, 3L)
  expect_length(r2$result$report$sources, 0)
  expect_equal(nrow(qda_sources()), 4L)
  expect_equal(r2$result$revision, rev + 1L)
})

test_that("table.import per_row junta las columnas como p\u00e1rrafos titulados", {
  local_empty_project()
  r <- qda_import_table(list(path = encuesta(), id_column = "id", text_columns = c("respuesta", "comentario"),
                             variable_columns = list(), source_naming = "per_row"))
  expect_equal(vapply(r$sources, `[[`, "", "name"), c("P01", "P02", "P03"))
  s <- qda_source(r$sources[[2]]$guid)
  expect_identical(s$text, "respuesta\nLo tomo con el desayuno\n\ncomentario\nDice que \"siempre\"")
})

test_that("table.import rechaza valores que no caben en el tipo y columnas inexistentes", {
  local_empty_project()
  f <- encuesta()
  e <- tryCatch(qda_import_table(list(path = f, id_column = "id", text_columns = list(),
                                      variable_columns = list(list(column = "sexo", type = "Integer")),
                                      source_naming = "per_cell")), error = identity)
  expect_s3_class(e, "E_VALIDATION")
  expect_match(conditionMessage(e), "'F' en la columna 'sexo'")
  expect_equal(nrow(DBI::dbGetQuery(qda_project_con(), "SELECT * FROM \"case\"")), 0L)
  expect_error(qda_import_table(list(path = f, id_column = "nada", text_columns = list("respuesta"),
                                     variable_columns = list(), source_naming = "per_cell")), class = "E_NOT_FOUND")
  expect_error(qda_import_table(list(path = f, id_column = "id", text_columns = list("id"),
                                     variable_columns = list(), source_naming = "per_cell")), class = "E_VALIDATION")
  qda_import_table(list(path = f, id_column = "id", text_columns = list(),
                        variable_columns = list(list(column = "sexo", type = "Text")), source_naming = "per_cell"))
  expect_error(qda_import_table(list(path = f, id_column = "id", text_columns = list(),
                                     variable_columns = list(list(column = "sexo", type = "Boolean")),
                                     source_naming = "per_cell")), class = "E_CONFLICT")
})

test_that("CSV en Windows-1252 y con comas", {
  local_empty_project()
  f <- withr::local_tempfile(fileext = ".csv")
  writeBin(c(charToRaw("id,nota\nA,"), as.raw(0xe9), charToRaw("xito\n")), f)
  pv <- qda_table_preview(f)
  expect_equal(pv$rows[[1]][[2]], "\u00e9xito")
  expect_error(qda_table_preview(withr::local_tempfile(fileext = ".ods")), class = "E_NOT_FOUND")
  g <- withr::local_tempfile(fileext = ".ods"); writeLines("x", g)
  expect_error(qda_table_preview(g), class = "E_UNSUPPORTED_FORMAT")
})

# Libro de códigos REFI-QDA -----------------------------------------------------

test_that("codebook.exportQdc escribe REFI-QDA y vuelve a importarse igual", {
  skip_if_not_installed("xml2")
  local_ref_project()
  qda_code_update(code_guid(qda_codes()$name[1]), list(description = "Con <marcas> & \"comillas\""))
  f <- withr::local_tempfile(fileext = ".qdc")
  r <- rpc("codebook.exportQdc", list(path = f))
  expect_null(r$error)
  expect_length(qda_validate_result("codebook.exportQdc", r$result), 0)
  doc <- xml2::read_xml(f)
  expect_equal(xml2::xml_name(doc), "CodeBook")
  expect_equal(xml2::xml_ns(doc)[[1]], "urn:QDA-XML:codebook:1.0")
  antes <- qda_codes()
  expect_equal(length(xml2::xml_find_all(doc, "//d1:Code", xml2::xml_ns(doc))), nrow(antes))
  # Importarlo sobre el mismo proyecto no cambia nada.
  rev <- qda_project()$revision
  imp <- qda_codebook_import(f)
  expect_length(imp$codes, nrow(antes))
  despues <- qda_codes()
  expect_identical(despues[, c("guid", "name", "description", "color", "parent_guid", "position", "is_codable")],
                   antes[, c("guid", "name", "description", "color", "parent_guid", "position", "is_codable")])
  # En un proyecto vacío reproduce la jerarquía con los mismos GUID.
  qda_close()
  local_empty_project()
  r2 <- rpc("codebook.importQdc", list(path = f))
  expect_null(r2$error)
  expect_length(qda_validate_result("codebook.importQdc", r2$result), 0)
  nuevo <- qda_codes()
  expect_setequal(nuevo$path, antes$path)
  expect_setequal(nuevo$guid, antes$guid)
})

test_that("codebook.importQdc de otro programa: GUID en may\u00fasculas, colores y avisos", {
  skip_if_not_installed("xml2")
  local_empty_project()
  r <- qda_codebook_import(fixture("libro.qdc"))
  cd <- qda_codes()
  expect_setequal(cd$path, c("Adherencia", "Adherencia > Olvido", "Adherencia > Rutina & h\u00e1bitos", "Familia"))
  adh <- cd[cd$name == "Adherencia", ]
  expect_equal(adh$guid, "a1b2c3d4-0000-4000-8000-000000000001")
  expect_false(adh$is_codable)
  expect_equal(adh$color, "#FF0000")
  expect_equal(adh$description, "C\u00f3mo la persona sigue el tratamiento.")
  expect_true(is.na(cd$color[cd$name == "Rutina & h\u00e1bitos"]))
  w <- unlist(r$warnings)
  expect_true(any(grepl("Color no v\u00e1lido", w)))
  expect_true(any(grepl("GUID no v\u00e1lido", w)))
  expect_true(any(grepl("Sets", w)))
  # Reimportar con un nombre cambiado actualiza por GUID.
  txt <- readLines(fixture("libro.qdc"), encoding = "UTF-8")
  f <- withr::local_tempfile(fileext = ".qdc")
  writeLines(sub("name=\"Olvido\"", "name=\"Olvidos\"", txt), f, useBytes = TRUE)
  qda_codebook_import(f)
  cd2 <- qda_codes()
  expect_equal(nrow(cd2), 4L)
  expect_equal(cd2$name[cd2$guid == "a1b2c3d4-0000-4000-8000-000000000002"], "Olvidos")
})

test_that("codebook.importQdc rechaza lo que no es un libro de c\u00f3digos", {
  skip_if_not_installed("xml2")
  local_empty_project()
  f <- withr::local_tempfile(fileext = ".qdc"); writeLines("<a><b/></a>", f)
  expect_error(qda_codebook_import(f), class = "E_UNSUPPORTED_FORMAT")
  g <- withr::local_tempfile(fileext = ".qdc"); writeLines("no es xml <", g)
  expect_error(qda_codebook_import(g), class = "E_UNSUPPORTED_FORMAT")
  h <- withr::local_tempfile(fileext = ".qdc")
  writeLines('<CodeBook xmlns="urn:QDA-XML:codebook:1.0"><Codes/></CodeBook>', h)
  expect_error(qda_codebook_import(h), class = "E_EMPTY_IMPORT")
  withr::local_options(codifica.has_pkg = function(p) p != "xml2")
  expect_error(qda_codebook_import(h), class = "E_MISSING_DEPENDENCY")
})
