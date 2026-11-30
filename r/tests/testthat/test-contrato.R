test_that("el contrato del paquete es el del repositorio", {
  repo <- testthat::test_path("..", "..", "..", "contract", "qda-rpc.openrpc.json")
  skip_if_not(file.exists(repo), "fuera del repositorio")
  expect_identical(unname(tools::md5sum(repo)), unname(tools::md5sum(codifica:::contract_path())))
  ref_repo <- testthat::test_path("..", "..", "..", "referencia")
  for (f in list.files(ref_repo, recursive = TRUE))
    expect_identical(unname(tools::md5sum(file.path(ref_repo, f))), unname(tools::md5sum(ref_file(f))), info = f)
})

test_that("el validador detecta incumplimientos", {
  v <- codifica:::json_validate
  s <- list(`$ref` = "#/components/schemas/SourceSummary")
  ok <- list(guid = "00000000-0000-4000-8000-000000000001", name = "a", n_codepoints = 1L, n_codings = 0L,
             modified_at = "2026-11-28T12:00:00Z")
  expect_length(v(ok, s), 0)
  expect_match(v(c(ok, extra = 1), s), "no permitidos")
  bad <- ok; bad$guid <- "ABC"
  expect_match(v(bad, s), "patr\u00f3n")
  bad <- ok; bad$n_codepoints <- -1L
  expect_match(v(bad, s), "menor")
  bad <- ok; bad$name <- NULL
  expect_match(v(bad, s), "faltan")
  bad <- ok; bad$modified_at <- "ayer"
  expect_match(v(bad, s), "ISO")
})

test_that("los m\u00e9todos implementados responden conforme al contrato", {
  d <- withr::local_tempdir()
  files <- qda_record_responses(d)
  methods <- codifica:::implemented_methods()
  all <- vapply(qda_contract()$methods, `[[`, "", "name")
  expect_true(all(c(vapply(qda_contract()$methods[vapply(qda_contract()$methods, function(m) identical(m$`x-stage`, "0.1"), NA)],
                           `[[`, "", "name")) %in% methods))
  # Los m\u00e9todos del contrato a\u00fan sin implementar responden -32601.
  for (m in setdiff(all, methods))
    expect_equal(rpc(m)$error$code, -32601L, info = m)
  checked <- character()
  for (m in methods) {
    f <- file.path(d, paste0(m, ".json"))
    expect_true(file.exists(f), info = m)
    if (!file.exists(f)) next
    rec <- jsonlite::fromJSON(f, simplifyVector = FALSE)
    expect_null(rec$response$error, info = m)
    expect_identical(rec$response$id, rec$request$id)
    errs <- qda_validate_result(m, rec$response$result)
    expect_identical(errs, character(), info = m)
    if (!length(errs) && is.null(rec$response$error)) checked <- c(checked, m)
  }
  expect_identical(sort(checked), sort(methods))
  # Los errores llevan el número del contrato y ErrorData.
  for (f in list.files(file.path(d, "errores"), full.names = TRUE)) {
    rec <- jsonlite::fromJSON(f, simplifyVector = FALSE)
    code <- tools::file_path_sans_ext(basename(f))
    expect_identical(rec$response$error$message, code)
    expect_identical(rec$response$error$code, qda_contract()$components$errors[[code]]$code)
    expect_length(codifica:::json_validate(rec$response$error$data, list(`$ref` = "#/components/schemas/ErrorData")), 0)
  }
  # Las grabaciones son deterministas.
  d2 <- withr::local_tempdir()
  qda_record_responses(d2)
  for (f in list.files(d, recursive = TRUE))
    expect_identical(unname(tools::md5sum(file.path(d2, f))), unname(tools::md5sum(file.path(d, f))), info = f)
})

test_that("los m\u00e9todos del contrato a\u00fan sin implementar responden -32601", {
  local_ref_project()
  all <- vapply(qda_contract()$methods, `[[`, "", "name")
  pending <- setdiff(all, codifica:::implemented_methods())
  for (m in pending) {
    r <- rpc(m)
    expect_equal(r$error$code, -32601L, info = m)
    expect_equal(r$error$data$method, m, info = m)
  }
  expect_null(qda_dispatch(list(jsonrpc = "2.0", method = pending[1])))
})

test_that("las respuestas grabadas del repositorio est\u00e1n al d\u00eda", {
  repo <- testthat::test_path("..", "..", "..", "contract", "recorded")
  skip_if_not(dir.exists(repo), "fuera del repositorio")
  d <- withr::local_tempdir()
  qda_record_responses(d)
  expect_identical(sort(list.files(repo, recursive = TRUE)), sort(list.files(d, recursive = TRUE)))
  for (f in list.files(d, recursive = TRUE))
    expect_identical(unname(tools::md5sum(file.path(repo, f))), unname(tools::md5sum(file.path(d, f))), info = f)
})

test_that("errores de protocolo JSON-RPC", {
  qda_close()
  expect_equal(rpc("no.existe")$error$code, -32601L)
  expect_equal(rpc("source.list")$error$data$code, "E_NO_PROJECT")
  bad <- wire(qda_dispatch(list(jsonrpc = "1.0", id = 1L, method = "source.list")))
  expect_equal(bad$error$code, -32600L)
  expect_null(qda_dispatch(list(jsonrpc = "2.0", method = "source.list")))
  disc <- rpc("rpc.discover")
  expect_equal(disc$result$info$version, "0.2.0")
  local_ref_project()
  r <- rpc("source.get", list(guid = "X"))
  expect_equal(r$error$data$code, "E_VALIDATION")
  r <- rpc("source.get", list())
  expect_match(r$error$data$message, "falta")
  r <- rpc("source.list", list(extra = 1))
  expect_match(r$error$data$message, "desconocidos")
  r <- rpc("code.update", list(guid = code_guid("Olvido"), fields = list(name = "Olvido 2", color = NULL)))
  expect_equal(r$result$code$name, "Olvido 2")
  expect_null(r$result$code$color)
  r <- rpc("code.create", list(name = "Ra\u00edz nueva", parent_guid = NULL))
  expect_null(r$result$code$parent_guid)
  expect_length(qda_validate_result("code.create", r$result), 0)
})

test_that("el servidor HTTP atiende con clave, solo en local, y escribe la l\u00ednea de arranque", {
  skip_on_cran()
  skip_if_not_installed("curl")
  rscript <- file.path(R.home("bin"), "Rscript")
  token <- "clave-de-prueba-0123456789"
  out <- withr::local_tempfile()
  f <- withr::local_tempfile(fileext = ".qda")
  qda_example(f); qda_close()
  libs <- paste(.libPaths(), collapse = .Platform$path.sep)
  withr::local_envvar(QDA_TOKEN = token, R_LIBS = libs)
  expr <- sprintf("codifica::qda_serve(path = '%s', user = 'Servidor')", f)
  pid_file <- withr::local_tempfile()
  system2(rscript, c("-e", shQuote(expr)), stdout = out, stderr = FALSE, wait = FALSE)
  ready <- NULL
  for (i in 1:100) {
    if (file.exists(out) && length(l <- readLines(out, warn = FALSE))) { ready <- jsonlite::fromJSON(l[1]); break }
    Sys.sleep(0.1)
  }
  expect_false(is.null(ready))
  expect_equal(ready$event, "qda-ready")
  expect_equal(ready$protocol, "0.2.0")
  withr::defer(tools::pskill(ready$pid))
  url <- sprintf("http://127.0.0.1:%d/rpc", ready$port)
  post <- function(body, auth = paste("Bearer", token), u = url) {
    h <- curl::new_handle()
    curl::handle_setheaders(h, "Content-Type" = "application/json", Authorization = auth)
    curl::handle_setopt(h, postfields = body)
    curl::curl_fetch_memory(u, handle = h)
  }
  r <- post('{"jsonrpc":"2.0","id":7,"method":"segments.query","params":{}}')
  expect_equal(r$status_code, 200L)
  res <- jsonlite::fromJSON(rawToChar(r$content), simplifyVector = FALSE)
  expect_equal(res$id, 7L)
  expect_length(res$result$segments, 26)
  expect_length(qda_validate_result("segments.query", res$result), 0)
  expect_equal(post('{"jsonrpc":"2.0","id":1,"method":"source.list"}', auth = "Bearer otra")$status_code, 401L)
  expect_equal(post('{"jsonrpc":"2.0","id":1,"method":"source.list"}', auth = "")$status_code, 401L)
  expect_equal(post("{", u = url)$status_code, 200L)
  expect_equal(jsonlite::fromJSON(rawToChar(post("{")$content))$error$code, -32700L)
  expect_equal(post("{}", u = sub("/rpc", "/otra", url))$status_code, 404L)
  batch <- post('[{"jsonrpc":"2.0","id":1,"method":"source.list"},{"jsonrpc":"2.0","method":"source.list"},{"jsonrpc":"2.0","id":2,"method":"code.list"}]')
  expect_length(jsonlite::fromJSON(rawToChar(batch$content), simplifyVector = FALSE), 2)
  expect_equal(post('{"jsonrpc":"2.0","method":"source.list"}')$status_code, 202L)
  # Host distinto del local (rebinding de DNS) se rechaza.
  h <- curl::new_handle()
  curl::handle_setheaders(h, Host = "malicioso.example", Authorization = paste("Bearer", token))
  curl::handle_setopt(h, postfields = "{}")
  expect_equal(curl::curl_fetch_memory(url, handle = h)$status_code, 403L)
})

test_that("el servidor exige clave e interfaz local", {
  expect_error(qda_serve(token = "", block = FALSE), "QDA_TOKEN")
  expect_error(qda_serve(host = "0.0.0.0", token = strrep("x", 20), block = FALSE), "local")
})
