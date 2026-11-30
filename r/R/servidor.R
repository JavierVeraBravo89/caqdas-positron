# Servidor HTTP local del contrato (N11).

local_hosts <- c("127.0.0.1", "localhost", "::1")

handle_body <- function(body) {
  parsed <- tryCatch(jsonlite::fromJSON(body, simplifyVector = FALSE), error = function(e) e)
  if (inherits(parsed, "error")) return(to_json(rpc_error(NULL, -32700L, "Parse error")))
  is_batch <- is.list(parsed) && is.null(names(parsed)) && length(parsed) > 0
  if (is.list(parsed) && length(parsed) == 0 && is.null(names(parsed)))
    return(to_json(rpc_error(NULL, -32600L, "Invalid Request")))
  if (is_batch) {
    out <- Filter(Negate(is.null), lapply(parsed, qda_dispatch))
    if (!length(out)) return(NULL)
    return(to_json(out))
  }
  out <- qda_dispatch(parsed)
  if (is.null(out)) NULL else to_json(out)
}

same_secret <- function(a, b) {
  a <- charToRaw(enc2utf8(a)); b <- charToRaw(enc2utf8(b))
  length(a) == length(b) && sum(as.integer(xor(a, b))) == 0
}

make_app <- function(token, port) {
  allowed_hosts <- c(sprintf("127.0.0.1:%d", port), sprintf("localhost:%d", port), sprintf("[::1]:%d", port))
  text <- function(status, msg) list(status = status, headers = list("Content-Type" = "text/plain; charset=utf-8"), body = charToRaw(enc2utf8(msg)))
  list(call = function(req) {
    if (!identical(req$PATH_INFO, "/rpc")) return(text(404L, "No encontrado"))
    if (!identical(req$REQUEST_METHOD, "POST")) return(text(405L, "Use POST"))
    host <- req$HTTP_HOST %||% ""
    if (!host %in% allowed_hosts) return(text(403L, "Host no permitido"))
    auth <- req$HTTP_AUTHORIZATION %||% ""
    if (!same_secret(auth, paste("Bearer", token))) return(text(401L, "Clave inv\u00e1lida"))
    raw <- req$rook.input$read()
    body <- rawToChar(raw); Encoding(body) <- "UTF-8"
    out <- handle_body(body)
    # 202 y no 204: httpuv 1.6 deja bytes de más tras un 204 y rompe la conexión reutilizada.
    if (is.null(out)) return(list(status = 202L, headers = list("Content-Type" = "text/plain"), body = ""))
    list(status = 200L, headers = list("Content-Type" = "application/json; charset=utf-8"), body = out)
  })
}

#' Servidor del contrato para la extensión
#'
#' Atiende JSON-RPC 2.0 en `POST /rpc`, solo en la interfaz local, con la
#' clave de `QDA_TOKEN` en la cabecera `Authorization: Bearer`. Al quedar
#' listo escribe una sola línea JSON en la salida estándar:
#' `{"event":"qda-ready","port":...,"protocol":"0.3.0","pid":...,"package_version":...}`.
#'
#' La extensión lo lanza con
#' `Rscript -e "codifica::qda_serve()"` y la variable `QDA_TOKEN` definida.
#'
#' @param path Proyecto para abrir al arrancar (opcional; también puede
#'   abrirse con `project.open`).
#' @param user Codificador, necesario si se indica `path`.
#' @param host Interfaz; solo se admiten direcciones locales.
#' @param port Puerto; 0 elige uno libre al azar.
#' @param token Clave obligatoria.
#' @param block Si es `FALSE`, devuelve el servidor sin bloquear (pruebas).
#' @return Si `block = FALSE`, el objeto de `httpuv`; si no, no vuelve.
#' @export
qda_serve <- function(path = NULL, user = NULL, host = "127.0.0.1", port = 0L,
                      token = Sys.getenv("QDA_TOKEN"), block = TRUE) {
  if (!host %in% local_hosts) stop("El servidor solo escucha en la interfaz local (127.0.0.1)")
  if (!is.character(token) || nchar(token) < 16)
    stop("Defina QDA_TOKEN con una clave de al menos 16 caracteres")
  if (!is.null(path)) qda_open(path, user %||% Sys.getenv("USER", "usuario"))
  if (identical(as.integer(port), 0L)) port <- httpuv::randomPort(host = host)
  port <- as.integer(port)
  srv <- httpuv::startServer(host, port, make_app(token, port))
  ready <- list(event = "qda-ready", port = port, protocol = protocol_version(),
                pid = Sys.getpid(), package_version = pkg_version())
  cat(to_json(ready), "\n", sep = "")
  utils::flush.console()
  if (!block) return(invisible(srv))
  on.exit({ httpuv::stopServer(srv); qda_close() })
  repeat httpuv::service(100)
}
