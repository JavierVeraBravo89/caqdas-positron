# Análisis (etapa A del contrato 0.2: analysis.frequencies, cooccurrence,
# matrix, network, words y export).
#
# Unidad básica: la codificación vigente (código aplicado a un tramo por un
# codificador). Con include_descendants (por omisión TRUE) cada código suma
# las codificaciones de sus subcódigos.

# Ejecuta fn(con) sobre el proyecto indicado: NULL = el abierto en la sesión;
# una ruta o el resultado de qda_open() = ese archivo (en solo lectura si no es
# el abierto).
with_con <- function(p, fn) {
  if (is.null(p)) return(fn(current_project()$con))
  path <- if (is.character(p) && length(p) == 1) p else if (is.list(p) && is.character(p$path)) p$path else
    qda_abort("E_VALIDATION", "'p' debe ser NULL, una ruta o el resultado de qda_open()", list(param = "p"))
  if (!file.exists(path)) qda_abort("E_NOT_FOUND", sprintf("No existe el archivo '%s'", path), list(path = path))
  path <- normalizePath(path, winslash = "/")
  cur <- .qda$project
  if (!is.null(cur) && DBI::dbIsValid(cur$con) && identical(cur$path, path)) return(fn(cur$con))
  con <- DBI::dbConnect(RSQLite::SQLite(), path, flags = RSQLite::SQLITE_RO)
  on.exit(DBI::dbDisconnect(con))
  DBI::dbExecute(con, "PRAGMA busy_timeout = 5000")
  fn(con)
}

# Arreglos JSON (listas sin nombres de escalares) -> vectores; recursivo.
simplify_args <- function(x) {
  if (!is.list(x)) return(x)
  if (is.null(names(x)) && length(x) && all(vapply(x, function(v) !is.list(v) && length(v) == 1, logical(1))))
    return(unlist(x))
  if (is.null(names(x)) && !length(x)) return(NULL)
  lapply(x, simplify_args)
}

r_literal <- function(x) paste(deparse(x, width.cutoff = 500L, control = c("keepNA", "niceNames")), collapse = " ")

# Llamada de R que reproduce el resultado; solo argumentos distintos del valor por omisión.
r_call <- function(fn, args) {
  args <- Filter(Negate(is.null), args)
  parts <- c("p", vapply(names(args), function(n) paste(n, "=", r_literal(args[[n]])), ""))
  sprintf("codifica::%s(%s)", fn, paste(parts, collapse = ", "))
}

norm_filter <- function(filter) {
  filter <- simplify_args(filter) %||% list()
  if (!is.list(filter) || (length(filter) && is.null(names(filter)))) qda_abort("E_VALIDATION", "'filter' debe ser una lista", list(param = "filter"))
  known <- c("code_guids", "include_descendants", "source_guids", "case_guids", "users", "variable")
  extra <- setdiff(names(filter), known)
  if (length(extra)) qda_abort("E_VALIDATION", sprintf("Campos de filtro desconocidos: %s", paste(extra, collapse = ", ")),
                               list(param = "filter"))
  if (!is.null(filter$variable)) {
    filter$variable$values <- as.list(filter$variable$values %||% list())
  }
  filter
}

# Filtro para r_call: sin campos vacíos.
filter_arg <- function(filter) {
  filter <- Filter(function(v) !is.null(v) && length(v) > 0, filter)
  if (isTRUE(filter$include_descendants)) filter$include_descendants <- NULL
  if (!length(filter)) NULL else filter
}

codings_base <- function(con) {
  # La CTE materializada lee cada fuente una sola vez. Unir directamente con
  # source obliga a SQLite a recorrer el texto completo de la fuente por cada
  # codificación (la tabla no tiene rowid y n_codepoints va después de
  # plain_text): en un proyecto de 50 entrevistas eran 0,4 s por consulta.
  df <- DBI::dbGetQuery(con,
    "WITH src AS MATERIALIZED (SELECT guid, name, n_codepoints FROM source WHERE deleted_at IS NULL)
     SELECT k.guid AS coding_guid, k.selection_guid, s.source_guid, src.name AS source_name, k.code_guid,
            s.start_pos AS start, s.end_pos AS \"end\", k.created_by AS user_guid, u.name AS user_name,
            s.kind AS kind, s.start_ms AS start_ms, s.end_ms AS end_ms, s.x AS x, s.y AS y, s.w AS w, s.h AS h,
            src.n_codepoints AS n_codepoints
     FROM coding k
     JOIN selection s ON s.guid = k.selection_guid AND s.deleted_at IS NULL
     JOIN src ON src.guid = s.source_guid
     JOIN code c ON c.guid = k.code_guid AND c.deleted_at IS NULL
     JOIN \"user\" u ON u.guid = k.created_by
     WHERE k.deleted_at IS NULL
     ORDER BY src.name, s.start_pos, s.end_pos, s.start_ms, s.end_ms, s.y, s.x, k.created_at, k.guid")
  df$start <- as.integer(df$start)
  df$end <- as.integer(df$end)
  # Un intervalo de audio o video cuenta como el trozo de transcripción que
  # cubre (si está sincronizada); una región de imagen no tiene texto. Sin
  # texto, start = end = 0, y el tramo no entra en superposición ni cercanía
  # de texto.
  media <- which(df$kind != "text")
  df$start[media] <- 0L
  df$end[media] <- 0L
  for (i in media[df$kind[media] == "time"]) {
    rng <- time_to_text(sync_df(con, df$source_guid[i]), as.integer(df$n_codepoints[i]), df$start_ms[i], df$end_ms[i])
    df$start[i] <- rng[1]; df$end[i] <- rng[2]
  }
  df$n_codepoints <- NULL
  df
}

# ¿Coocurren dos selecciones de la misma fuente? Para overlap: dos intervalos
# se comparan por tiempo, dos regiones por área, y lo demás por el texto que
# cubren. Para proximity, solo por texto.
selection_gap_keep <- function(m, mode, dist) {
  text_ok <- m$end.a > m$start.a & m$end.b > m$start.b
  gap <- pmax(m$start.a, m$start.b) - pmin(m$end.a, m$end.b)
  keep <- text_ok & (if (mode == "overlap") gap < 0 else gap <= dist)
  if (mode == "overlap") {
    tt <- m$kind.a == "time" & m$kind.b == "time"
    keep[tt] <- (pmax(m$start_ms.a, m$start_ms.b) < pmin(m$end_ms.a, m$end_ms.b))[tt]
    rr <- m$kind.a == "region" & m$kind.b == "region"
    keep[rr] <- (pmax(m$x.a, m$x.b) < pmin(m$x.a + m$w.a, m$x.b + m$w.b) &
                 pmax(m$y.a, m$y.b) < pmin(m$y.a + m$h.a, m$y.b + m$h.b))[rr]
  }
  keep & !is.na(keep)
}

# Codificación -> casos (por la fuente o por el tramo).
coding_cases <- function(con) {
  DBI::dbGetQuery(con,
    "SELECT DISTINCT k.guid AS coding_guid, m.case_guid
     FROM coding k
     JOIN selection s ON s.guid = k.selection_guid AND s.deleted_at IS NULL
     JOIN case_member m ON (m.target_type = 'source' AND m.target_guid = s.source_guid)
                        OR (m.target_type = 'selection' AND m.target_guid = s.guid)
     JOIN \"case\" c ON c.guid = m.case_guid AND c.deleted_at IS NULL
     WHERE k.deleted_at IS NULL")
}

variable_live <- function(con, guid, arg) live_row(con, "variable", guid, "la variable", arg)

# Codificación -> claves de valor de una variable (de su fuente y de sus casos).
# Las codificaciones sin valor llevan clave NA.
coding_values <- function(con, base, cc, variable_guid) {
  var <- variable_live(con, variable_guid, "variable_guid")
  vals <- DBI::dbGetQuery(con, "SELECT target_type, target_guid, value FROM variable_value
                                WHERE variable_guid = ? AND value IS NOT NULL", params = list(variable_guid))
  vals$key <- vapply(vals$value, value_key, "", type = var$type, USE.NAMES = FALSE)
  sv <- vals[vals$target_type == "source", , drop = FALSE]
  cv <- vals[vals$target_type == "case", , drop = FALSE]
  a <- data.frame(coding_guid = base$coding_guid, key = sv$key[match(base$source_guid, sv$target_guid)],
                  stringsAsFactors = FALSE)
  b <- data.frame(coding_guid = cc$coding_guid, key = cv$key[match(cc$case_guid, cv$target_guid)], stringsAsFactors = FALSE)
  out <- unique(rbind(a[!is.na(a$key), ], b[!is.na(b$key), ]))
  none <- setdiff(base$coding_guid, out$coding_guid)
  out <- rbind(out, data.frame(coding_guid = none, key = rep(NA_character_, length(none)), stringsAsFactors = FALSE))
  attr(out, "type") <- var$type
  out
}

values_to_keys <- function(values, type) {
  vapply(values, function(v) if (is.null(v)) NA_character_ else value_key(encode_value(v, type), type), "")
}

# Orden de árbol (preorden) de los códigos vigentes.
code_preorder <- function(codes) {
  out <- character()
  visit <- function(parent) {
    idx <- which(if (is.null(parent)) is.na(codes$parent_guid) else (!is.na(codes$parent_guid) & codes$parent_guid == parent))
    idx <- idx[order(codes$position[idx], codes$name[idx])]
    for (i in idx) { out <<- c(out, codes$guid[i]); visit(codes$guid[i]) }
  }
  visit(NULL)
  c(out, setdiff(codes$guid, out))
}

code_descendants <- function(codes, guid) {
  out <- character()
  front <- guid
  while (length(front)) {
    kids <- codes$guid[!is.na(codes$parent_guid) & codes$parent_guid %in% front]
    kids <- setdiff(kids, c(out, guid))
    out <- c(out, kids)
    front <- kids
  }
  out
}

# Datos filtrados para un análisis: codificaciones (una fila por código de
# análisis, ya sumados los subcódigos), casos y códigos.
analysis_data <- function(con, filter) {
  filter <- norm_filter(filter)
  codes <- codes_df(con)
  base <- codings_base(con)
  cc <- coding_cases(con)
  if (length(filter$code_guids)) {
    for (g in filter$code_guids) code_live(con, g, "filter.code_guids")
    set <- unique(filter$code_guids)
  } else set <- codes$guid
  set <- code_preorder(codes)[code_preorder(codes) %in% set]
  if (length(filter$source_guids)) base <- base[base$source_guid %in% filter$source_guids, , drop = FALSE]
  if (length(filter$users))
    base <- base[base$user_guid %in% filter$users | base$user_name %in% filter$users, , drop = FALSE]
  if (length(filter$case_guids))
    base <- base[base$coding_guid %in% cc$coding_guid[cc$case_guid %in% filter$case_guids], , drop = FALSE]
  if (!is.null(filter$variable)) {
    cv <- coding_values(con, base, cc, filter$variable$variable_guid)
    keys <- values_to_keys(filter$variable$values, attr(cv, "type"))
    ok <- cv$coding_guid[cv$key %in% keys | (is.na(cv$key) & any(is.na(keys)))]
    base <- base[base$coding_guid %in% ok, , drop = FALSE]
  }
  rollup <- !isFALSE(filter$include_descendants)
  members <- lapply(set, function(g) if (rollup) c(g, code_descendants(codes, g)) else g)
  names(members) <- set
  parts <- lapply(set, function(g) {
    rows <- base[base$code_guid %in% members[[g]], , drop = FALSE]
    if (!nrow(rows)) return(NULL)
    rows$acode <- g
    rows
  })
  cod <- do.call(rbind, c(list(cbind(base[0, , drop = FALSE], acode = character())), parts))
  # Pares ancestro-descendiente: su coocurrencia es trivial y se omite.
  related <- function(a, b) b %in% code_descendants(codes, a) || a %in% code_descendants(codes, b)
  list(codes = codes, set = set, base = base, cod = cod, cc = cc[cc$coding_guid %in% base$coding_guid, , drop = FALSE],
       filter = filter, related = related)
}

code_refs <- function(codes, set) {
  i <- match(set, codes$guid)
  lapply(i, function(k) list(code_guid = codes$guid[k], code_name = codes$name[k], code_path = codes$path[k],
                             color = nz(codes$color[k])))
}

union_length <- function(start, end) {
  if (!length(start)) return(0L)
  o <- order(start, end)
  start <- start[o]; end <- end[o]
  total <- 0L; cs <- start[1]; ce <- end[1]
  for (i in seq_along(start)[-1]) {
    if (start[i] <= ce) ce <- max(ce, end[i]) else { total <- total + (ce - cs); cs <- start[i]; ce <- end[i] }
  }
  as.integer(total + (ce - cs))
}

freq_stats <- function(rows, cc) {
  sel <- unique(rows[, c("selection_guid", "source_guid", "start", "end")])
  cp <- sum(vapply(split(sel, sel$source_guid), function(s) union_length(s$start, s$end), integer(1)))
  list(n_codings = length(unique(rows$coding_guid)), n_sources = length(unique(rows$source_guid)),
       n_cases = length(unique(cc$case_guid[cc$coding_guid %in% rows$coding_guid])), n_codepoints = as.integer(cp))
}

# Asignación de codificaciones a grupos o columnas: data.frame (coding_guid, key, label).
group_assign <- function(con, d, by, variable_guid = NULL, all_levels = FALSE) {
  b <- d$base
  switch(by,
    source = {
      out <- data.frame(coding_guid = b$coding_guid, key = b$source_guid, label = b$source_name, stringsAsFactors = FALSE)
      if (all_levels) {
        src <- DBI::dbGetQuery(con, "SELECT guid AS key, name AS label FROM source WHERE deleted_at IS NULL ORDER BY name, created_at")
        if (length(d$filter$source_guids)) src <- src[src$key %in% d$filter$source_guids, , drop = FALSE]
        if (length(d$filter$case_guids)) {
          m <- case_members(con)
          src <- src[src$key %in% c(m$target_guid[m$case_guid %in% d$filter$case_guids & m$target_type == "source"],
                                   b$source_guid), , drop = FALSE]
        }
        attr(out, "levels") <- src
      }
      out
    },
    case = {
      cs <- cases_df(con)
      out <- data.frame(coding_guid = d$cc$coding_guid, key = d$cc$case_guid,
                        label = cs$name[match(d$cc$case_guid, cs$guid)], stringsAsFactors = FALSE)
      if (all_levels) {
        lv <- data.frame(key = cs$guid, label = cs$name, stringsAsFactors = FALSE)
        if (length(d$filter$case_guids)) lv <- lv[lv$key %in% d$filter$case_guids, , drop = FALSE]
        attr(out, "levels") <- lv
      }
      out
    },
    user = {
      out <- data.frame(coding_guid = b$coding_guid, key = b$user_guid, label = b$user_name, stringsAsFactors = FALSE)
      lv <- unique(out[, c("key", "label")])
      attr(out, "levels") <- lv[order(lv$label), , drop = FALSE]
      out
    },
    variable = {
      if (is.null(variable_guid))
        qda_abort("E_VALIDATION", "Falta 'variable_guid' para agrupar por variable", list(param = "variable_guid"))
      cv <- coding_values(con, b, d$cc, variable_guid)
      type <- attr(cv, "type")
      lab <- ifelse(is.na(cv$key), "(sin valor)", cv$key)
      out <- data.frame(coding_guid = cv$coding_guid, key = ifelse(is.na(cv$key), "NA", cv$key), label = lab,
                        stringsAsFactors = FALSE)
      lv <- unique(out[, c("key", "label")])
      ord <- if (type %in% c("Integer", "Float")) order(is.na(suppressWarnings(as.numeric(lv$key))), suppressWarnings(as.numeric(lv$key)))
        else order(lv$key == "NA", lv$key)
      attr(out, "levels") <- lv[ord, , drop = FALSE]
      out
    })
}

frequencies_impl <- function(con, filter = NULL, group_by = "none", variable_guid = NULL) {
  group_by <- group_by %||% "none"
  if (!group_by %in% c("none", "source", "case", "user", "variable"))
    qda_abort("E_VALIDATION", "group_by debe ser none, source, case, user o variable", list(param = "group_by"))
  d <- analysis_data(con, filter)
  rows <- list()
  add <- function(g, key, label, sub) {
    i <- match(g, d$codes$guid)
    rows[[length(rows) + 1]] <<- c(list(code_guid = g, code_name = d$codes$name[i], code_path = d$codes$path[i],
                                        group_key = key, group_label = label), freq_stats(sub, d$cc))
  }
  if (group_by == "none") {
    for (g in d$set) add(g, NA_character_, NA_character_, d$cod[d$cod$acode == g, , drop = FALSE])
  } else {
    ga <- group_assign(con, d, group_by, variable_guid)
    lv <- unique(ga[, c("key", "label")])
    if (!is.null(attr(ga, "levels"))) lv <- attr(ga, "levels")
    else lv <- lv[order(lv$label), , drop = FALSE]
    for (g in d$set) {
      sub <- d$cod[d$cod$acode == g, , drop = FALSE]
      for (j in seq_len(nrow(lv))) {
        s2 <- sub[sub$coding_guid %in% ga$coding_guid[ga$key == lv$key[j]], , drop = FALSE]
        if (nrow(s2)) add(g, lv$key[j], lv$label[j], s2)
      }
    }
  }
  df <- if (length(rows)) do.call(rbind, lapply(rows, as.data.frame, stringsAsFactors = FALSE)) else
    data.frame(code_guid = character(), code_name = character(), code_path = character(), group_key = character(),
               group_label = character(), n_codings = integer(), n_sources = integer(), n_cases = integer(),
               n_codepoints = integer(), stringsAsFactors = FALSE)
  rownames(df) <- NULL
  call <- r_call("qda_frequencies", list(filter = filter_arg(d$filter), group_by = if (group_by != "none") group_by,
                                         variable_guid = variable_guid))
  list(rows = df, r_call = call)
}

# Unidades de coocurrencia por código de análisis.
cooc_units <- function(d, mode) {
  split_units <- function(col) lapply(stats::setNames(d$set, d$set), function(g) unique(d$cod[[col]][d$cod$acode == g]))
  switch(mode,
    same_source = split_units("source_guid"),
    same_case = lapply(stats::setNames(d$set, d$set), function(g)
      unique(d$cc$case_guid[d$cc$coding_guid %in% d$cod$coding_guid[d$cod$acode == g]])),
    split_units("selection_guid"))
}

# Pares ordenados de tramos (a, b) de una misma fuente que coocurren,
# incluido cada tramo consigo mismo. Se calcula una sola vez para todo el
# proyecto con vectores, en vez de cruzar tablas para cada par de códigos: con
# 90 códigos son 4.005 pares, y la versión anterior tardaba unos 10 s en un
# proyecto de 50 entrevistas (ver evaluacion/proyecto-grande).
cooc_selection_pairs <- function(sel, mode, dist) {
  idx <- split(seq_len(nrow(sel)), sel$source_guid)
  ia <- unlist(lapply(idx, function(k) rep(k, times = length(k))), use.names = FALSE)
  ib <- unlist(lapply(idx, function(k) rep(k, each = length(k))), use.names = FALSE)
  cols <- c("start", "end", "kind", "start_ms", "end_ms", "x", "y", "w", "h")
  m <- c(stats::setNames(lapply(cols, function(cn) sel[[cn]][ia]), paste0(cols, ".a")),
         stats::setNames(lapply(cols, function(cn) sel[[cn]][ib]), paste0(cols, ".b")))
  keep <- if (length(ia)) selection_gap_keep(m, mode, dist) else logical()
  data.frame(a = ia[keep], b = ib[keep])
}

cooccurrence_impl <- function(con, filter = NULL, mode = "overlap", distance = NULL, include_pairs = FALSE) {
  mode <- mode %||% "overlap"
  if (!mode %in% c("overlap", "proximity", "same_source", "same_case"))
    qda_abort("E_VALIDATION", "mode debe ser overlap, proximity, same_source o same_case", list(param = "mode"))
  dist <- if (is.null(distance)) 100L else check_position(distance, "distance")
  d <- analysis_data(con, filter)
  units <- cooc_units(d, mode)
  set <- sort(d$set)
  k <- length(set)
  # Pares ancestro-descendiente: su coocurrencia es trivial y se omite.
  related <- matrix(FALSE, k, k)
  for (i in seq_len(k)) {
    j <- match(code_descendants(d$codes, set[i]), set)
    j <- j[!is.na(j)]
    related[i, j] <- TRUE; related[j, i] <- TRUE
  }
  nu <- lengths(units)[set]
  cells <- list()
  if (mode %in% c("overlap", "proximity")) {
    sel <- unique(d$cod[, c("selection_guid", "source_guid", "start", "end", "kind", "start_ms", "end_ms", "x", "y", "w", "h")])
    sel <- sel[order(sel$source_guid, sel$start, sel$end, sel$selection_guid), , drop = FALSE]
    sp <- cooc_selection_pairs(sel, mode, dist)
    # Cada par de tramos se multiplica por los códigos de análisis de cada tramo.
    sc <- unique(d$cod[, c("selection_guid", "acode")])
    sc$si <- match(sc$selection_guid, sel$selection_guid)
    sc$ci <- match(sc$acode, set)
    by_sel <- split(sc$ci, factor(sc$si, levels = seq_len(nrow(sel))))
    ca <- by_sel[sp$a]; cb <- by_sel[sp$b]
    na <- lengths(ca); nb <- lengths(cb)
    rep_pair <- rep(seq_len(nrow(sp)), na * nb)
    x <- data.frame(
      a = sp$a[rep_pair], b = sp$b[rep_pair],
      i = unlist(lapply(seq_len(nrow(sp)), function(r) rep(ca[[r]], times = nb[r])), use.names = FALSE),
      j = unlist(lapply(seq_len(nrow(sp)), function(r) rep(cb[[r]], each = na[r])), use.names = FALSE))
    x <- x[x$i < x$j, , drop = FALSE]
    x <- x[!related[cbind(x$i, x$j)], , drop = FALSE]
    # Un par de tramos cuenta una vez por par de códigos, sin importar el orden.
    lo <- pmin(x$a, x$b); hi <- pmax(x$a, x$b)
    x <- x[!duplicated(data.frame(x$i, x$j, lo, hi)), , drop = FALSE]
    x <- x[order(x$i, x$j, pmin(x$a, x$b), pmax(x$a, x$b)), , drop = FALSE]
    grp <- split(seq_len(nrow(x)), factor(x$i * (k + 1) + x$j, levels = unique(x$i * (k + 1) + x$j)))
    for (g in grp) {
      i <- x$i[g[1]]; j <- x$j[g[1]]
      n <- length(g)
      # Tramos de a y de b que coocurren, sobre todos los tramos de a y de b.
      jac <- (length(unique(x$a[g])) + length(unique(x$b[g]))) / (nu[i] + nu[j])
      cell <- list(code_a = set[i], code_b = set[j], n = as.integer(n), jaccard = round(min(max(jac, 0), 1), 4))
      if (isTRUE(include_pairs))
        cell$selection_pairs <- lapply(g, function(r) list(sel$selection_guid[x$a[r]], sel$selection_guid[x$b[r]]))
      cells[[length(cells) + 1]] <- cell
    }
  } else {
    for (i in seq_len(k)) for (j in seq_len(k)) {
      if (j <= i || !nu[i] || !nu[j] || related[i, j]) next
      a <- set[i]; b <- set[j]
      n <- length(intersect(units[[a]], units[[b]]))
      if (!n) next
      jac <- n / length(union(units[[a]], units[[b]]))
      cells[[length(cells) + 1]] <- list(code_a = a, code_b = b, n = as.integer(n), jaccard = round(min(max(jac, 0), 1), 4))
    }
  }
  call <- r_call("qda_cooccurrence", list(filter = filter_arg(d$filter), mode = if (mode != "overlap") mode,
                                          distance = if (mode == "proximity" && !is.null(distance)) dist,
                                          include_pairs = if (isTRUE(include_pairs)) TRUE))
  list(codes = code_refs(d$codes, d$set), cells = cells, r_call = call)
}

matrix_impl <- function(con, filter = NULL, columns, variable_guid = NULL) {
  if (!is.character(columns) || length(columns) != 1 || !columns %in% c("source", "case", "variable", "user"))
    qda_abort("E_VALIDATION", "columns debe ser source, case, variable o user", list(param = "columns"))
  d <- analysis_data(con, filter)
  ga <- group_assign(con, d, columns, variable_guid, all_levels = TRUE)
  lv <- attr(ga, "levels")
  type <- switch(columns, variable = "variable_value", columns)
  cols <- lapply(seq_len(nrow(lv)), function(j) list(key = lv$key[j], label = lv$label[j], type = type))
  # Conteo por tabla cruzada, sin recorrer cada celda (90 códigos x 50
  # fuentes eran 1,2 s).
  n <- matrix(0L, length(d$set), nrow(lv))
  u <- n
  x <- merge(d$cod[, c("coding_guid", "acode", "source_guid"), drop = FALSE],
             ga[, c("coding_guid", "key"), drop = FALSE], by = "coding_guid")
  x$i <- match(x$acode, d$set); x$j <- match(x$key, lv$key)
  x <- x[!is.na(x$i) & !is.na(x$j), , drop = FALSE]
  cnt <- function(cols) {
    y <- unique(x[, c("i", "j", cols), drop = FALSE])
    tab <- table(factor(y$i, levels = seq_along(d$set)), factor(y$j, levels = seq_len(nrow(lv))))
    matrix(as.integer(tab), nrow = length(d$set))
  }
  if (nrow(x) && nrow(lv)) { n <- cnt("coding_guid"); u <- cnt("source_guid") }
  rs <- rowSums(n); cs <- colSums(n)
  pct <- function(x, tot) if (tot > 0) round(100 * x / tot, 2) else 0
  cells <- list()
  for (i in seq_along(d$set)) for (j in seq_len(nrow(lv)))
    cells[[length(cells) + 1]] <- list(code_guid = d$set[i], column_key = lv$key[j], n_codings = n[i, j],
                                       n_units = u[i, j], pct_row = pct(n[i, j], rs[i]), pct_col = pct(n[i, j], cs[j]))
  call <- r_call("qda_matrix", list(filter = filter_arg(d$filter), columns = columns, variable_guid = variable_guid))
  list(rows = code_refs(d$codes, d$set), columns = cols, cells = cells, r_call = call)
}

network_impl <- function(con, filter = NULL, include = NULL, min_weight = NULL, mode = NULL) {
  include <- unlist(include) %||% c("hierarchy", "cooccurrence")
  bad <- setdiff(include, c("hierarchy", "cooccurrence", "relation"))
  if (length(bad)) qda_abort("E_VALIDATION", "include admite hierarchy, cooccurrence y relation", list(param = "include"))
  minw <- if (is.null(min_weight)) 1L else max(check_position(min_weight, "min_weight"), 1L)
  d <- analysis_data(con, filter)
  fr <- frequencies_impl(con, d$filter)$rows
  nodes <- lapply(d$set, function(g) {
    i <- match(g, d$codes$guid)
    par <- d$codes$parent_guid[i]
    list(id = g, code_guid = g, label = d$codes$name[i], color = nz(d$codes$color[i]),
         n_codings = fr$n_codings[match(g, fr$code_guid)], parent_id = if (!is.na(par) && par %in% d$set) par else NULL)
  })
  edges <- list()
  if ("hierarchy" %in% include) for (nd in nodes) if (!is.null(nd$parent_id))
    edges[[length(edges) + 1]] <- list(source = nd$parent_id, target = nd$id, kind = "hierarchy", weight = 1,
                                       label = NULL, directed = TRUE)
  if ("cooccurrence" %in% include) {
    co <- cooccurrence_impl(con, d$filter, mode %||% "overlap")
    for (c in co$cells) if (c$n >= minw)
      edges[[length(edges) + 1]] <- list(source = c$code_a, target = c$code_b, kind = "cooccurrence", weight = c$n,
                                         label = NULL, directed = FALSE)
  }
  # Relaciones con nombre entre códigos (etapa B, tabla code_relation de la migración 003).
  if ("relation" %in% include && DBI::dbExistsTable(con, "code_relation"))
    edges <- c(edges, relation_network_edges(con, d$set))
  inc <- if (!setequal(include, c("hierarchy", "cooccurrence"))) include
  call <- r_call("qda_network", list(filter = filter_arg(d$filter), include = inc,
                                     min_weight = if (!is.null(min_weight) && minw != 1L) minw,
                                     mode = if (!is.null(mode) && mode != "overlap") mode))
  list(nodes = nodes, edges = edges, r_call = call)
}

stopword_list <- function(lang) {
  if (identical(lang, "none")) return(character())
  f <- system.file("stopwords", paste0(lang, ".txt"), package = "codifica", mustWork = TRUE)
  w <- readLines(f, encoding = "UTF-8", warn = FALSE)
  enc2utf8(w[nzchar(w)])
}

words_impl <- function(con, filter = NULL, scope = "sources", stopwords = "es", extra_stopwords = NULL,
                       min_length = 3L, top = 100L) {
  scope <- scope %||% "sources"
  stopwords <- stopwords %||% "es"
  if (!scope %in% c("sources", "codings")) qda_abort("E_VALIDATION", "scope debe ser sources o codings", list(param = "scope"))
  if (!stopwords %in% c("es", "en", "none")) qda_abort("E_VALIDATION", "stopwords debe ser es, en o none", list(param = "stopwords"))
  minl <- if (is.null(min_length)) 3L else check_position(min_length, "min_length")
  top_n <- if (is.null(top)) 100L else check_position(top, "top")
  extra <- tolower(enc2utf8(as.character(unlist(extra_stopwords))))
  d <- analysis_data(con, filter)
  src <- DBI::dbGetQuery(con, "SELECT guid, plain_text FROM source WHERE deleted_at IS NULL ORDER BY name, created_at")
  Encoding(src$plain_text) <- "UTF-8"
  if (scope == "sources") {
    f <- d$filter
    keep <- rep(TRUE, nrow(src))
    if (length(f$source_guids)) keep <- keep & src$guid %in% f$source_guids
    if (length(f$case_guids)) {
      m <- case_members(con)
      keep <- keep & src$guid %in% m$target_guid[m$target_type == "source" & m$case_guid %in% f$case_guids]
    }
    if (!is.null(f$variable)) {
      var <- variable_live(con, f$variable$variable_guid, "filter.variable.variable_guid")
      keys <- values_to_keys(f$variable$values, var$type)
      vals <- live_values(con)
      vals <- vals[vals$variable_guid == var$guid, , drop = FALSE]
      vals$key <- vapply(vals$value, value_key, "", type = var$type, USE.NAMES = FALSE)
      m <- case_members(con)
      ck <- vals[vals$target_type == "case", , drop = FALSE]
      sk <- vals[vals$target_type == "source", , drop = FALSE]
      has <- lapply(src$guid, function(g) unique(c(sk$key[sk$target_guid == g],
        ck$key[ck$target_guid %in% m$case_guid[m$target_type == "source" & m$target_guid == g]])))
      keep <- keep & vapply(has, function(k) any(k %in% keys) || (!length(k) && any(is.na(keys))), logical(1))
    }
    texts <- data.frame(source_guid = src$guid[keep], text = src$plain_text[keep], stringsAsFactors = FALSE)
  } else {
    sel <- unique(d$cod[, c("source_guid", "start", "end")])
    pieces <- lapply(split(sel, sel$source_guid), function(s) {
      txt <- src$plain_text[match(s$source_guid[1], src$guid)]
      o <- order(s$start, s$end); s <- s[o, ]
      out <- character(); cs <- s$start[1]; ce <- s$end[1]
      for (i in seq_len(nrow(s))[-1]) {
        if (s$start[i] <= ce) ce <- max(ce, s$end[i])
        else { out <- c(out, substr(txt, cs + 1L, ce)); cs <- s$start[i]; ce <- s$end[i] }
      }
      data.frame(source_guid = s$source_guid[1], text = c(out, substr(txt, cs + 1L, ce)), stringsAsFactors = FALSE)
    })
    texts <- do.call(rbind, c(list(data.frame(source_guid = character(), text = character(), stringsAsFactors = FALSE)),
                              unname(pieces)))
  }
  stop_w <- c(stopword_list(stopwords), extra)
  tok <- lapply(texts$text, function(t) {
    w <- strsplit(tolower(t), "[^\\p{L}\\p{N}]+", perl = TRUE)[[1]]
    w <- w[nzchar(w) & grepl("\\p{L}", w, perl = TRUE) & nchar(w) >= minl]
    w[!w %in% stop_w]
  })
  all <- data.frame(word = unlist(tok), source_guid = rep(texts$source_guid, lengths(tok)), stringsAsFactors = FALSE)
  if (nrow(all)) {
    n <- table(all$word)
    ns <- tapply(all$source_guid, all$word, function(x) length(unique(x)))
    df <- data.frame(word = names(n), n = as.integer(n), n_sources = as.integer(ns[names(n)]), stringsAsFactors = FALSE)
    df <- df[order(-df$n, df$word), , drop = FALSE]
  } else df <- data.frame(word = character(), n = integer(), n_sources = integer(), stringsAsFactors = FALSE)
  n_tokens <- nrow(all)
  if (top_n > 0) df <- utils::head(df, top_n)
  rownames(df) <- NULL
  call <- r_call("qda_words", list(filter = filter_arg(d$filter), scope = if (scope != "sources") scope,
                                   stopwords = if (stopwords != "es") stopwords,
                                   extra_stopwords = if (length(extra)) unlist(extra_stopwords),
                                   min_length = if (minl != 3L) minl, top = if (top_n != 100L) top_n))
  list(words = df, n_tokens = as.integer(n_tokens), r_call = call)
}

# --- Funciones de R ---------------------------------------------------------

#' Frecuencia de códigos
#'
#' @param p Proyecto: `NULL` (el abierto en la sesión), una ruta o el resultado
#'   de [qda_open()].
#' @param filter Lista con los campos de `AnalysisFilter` del contrato, todos
#'   opcionales: `code_guids`, `include_descendants` (por omisión `TRUE`: cada
#'   código suma las codificaciones de sus subcódigos), `source_guids`,
#'   `case_guids`, `users` (GUID o nombres) y `variable =
#'   list(variable_guid, values)`.
#' @param group_by `"none"`, `"source"`, `"case"`, `"user"` o `"variable"`.
#' @param variable_guid Variable para `group_by = "variable"`. Los tramos sin
#'   valor quedan en el grupo `"NA"` con etiqueta `"(sin valor)"`.
#' @return `data.frame` con `code_guid`, `code_name`, `code_path`,
#'   `group_key`, `group_label`, `n_codings`, `n_sources`, `n_cases` y
#'   `n_codepoints` (puntos de código cubiertos, sin contar dos veces los
#'   tramos superpuestos). Sin agrupar hay una fila por código; agrupando,
#'   solo las combinaciones con codificaciones.
#' @examples
#' f <- tempfile(fileext = ".qda")
#' qda_example(f)
#' qda_frequencies()
#' qda_close()
#' @export
qda_frequencies <- function(p = NULL, filter = NULL, group_by = "none", variable_guid = NULL) {
  with_con(p, function(con) {
    r <- frequencies_impl(con, filter, group_by, variable_guid)
    structure(r$rows, r_call = r$r_call)
  })
}

#' Coocurrencia de códigos
#'
#' @inheritParams qda_frequencies
#' @param mode `"overlap"` (tramos que se superponen), `"proximity"` (tramos
#'   a no más de `distance` puntos de código), `"same_source"` o
#'   `"same_case"`.
#' @param distance Distancia máxima para `proximity`; por omisión 100.
#' @param include_pairs Si es `TRUE`, agrega los pares de tramos de cada
#'   celda (solo para `overlap` y `proximity`).
#' @return `data.frame` con una fila por par de códigos que coocurren:
#'   `code_a`, `code_b`, sus nombres (`code_a_name`, `code_b_name`), `n` y
#'   `jaccard`. Con `same_source` y `same_case`, `n` es el número de fuentes
#'   o casos donde aparecen ambos códigos y `jaccard` es el índice de Jaccard
#'   de esos conjuntos. Con `overlap` y `proximity`, `n` es el número de pares
#'   de tramos (uno de cada código) que se superponen o están cerca, y
#'   `jaccard` es la proporción de tramos de ambos códigos que participan en
#'   algún par (0 a 1). Se omiten los pares ancestro-descendiente. El
#'   atributo `codes` lista los códigos analizados.
#' @export
qda_cooccurrence <- function(p = NULL, filter = NULL, mode = "overlap", distance = NULL, include_pairs = FALSE) {
  with_con(p, function(con) {
    r <- cooccurrence_impl(con, filter, mode, distance, include_pairs)
    codes <- do.call(rbind, c(list(data.frame(code_guid = character(), code_name = character(), code_path = character(),
                                              stringsAsFactors = FALSE)),
                              lapply(r$codes, function(x) data.frame(x[c("code_guid", "code_name", "code_path")], stringsAsFactors = FALSE))))
    nm <- stats::setNames(codes$code_name, codes$code_guid)
    df <- data.frame(code_a = vapply(r$cells, `[[`, "", "code_a"), code_b = vapply(r$cells, `[[`, "", "code_b"),
                     n = vapply(r$cells, `[[`, 0L, "n"), jaccard = vapply(r$cells, `[[`, 0, "jaccard"),
                     stringsAsFactors = FALSE)
    df$code_a_name <- unname(nm[df$code_a])
    df$code_b_name <- unname(nm[df$code_b])
    df <- df[, c("code_a", "code_a_name", "code_b", "code_b_name", "n", "jaccard")]
    if (isTRUE(include_pairs)) df$selection_pairs <- lapply(r$cells, function(c) do.call(rbind, lapply(c$selection_pairs, unlist)))
    structure(df, codes = codes, r_call = r$r_call)
  })
}

#' Matriz de códigos por fuente, caso, valor de variable o codificador
#'
#' @inheritParams qda_frequencies
#' @param columns `"source"`, `"case"`, `"variable"` o `"user"`.
#' @param variable_guid Variable para `columns = "variable"`.
#' @return `data.frame` largo con una fila por código y columna (incluidos los
#'   ceros): `code_guid`, `code_name`, `code_path`, `column_key`,
#'   `column_label`, `n_codings`, `n_units` (fuentes distintas),
#'   `pct_row` y `pct_col` (porcentajes de la fila y de la columna). Para una
#'   tabla ancha use `xtabs(n_codings ~ code_name + column_label, m)`.
#' @export
qda_matrix <- function(p = NULL, filter = NULL, columns = "source", variable_guid = NULL) {
  with_con(p, function(con) {
    r <- matrix_impl(con, filter, columns, variable_guid)
    rows <- stats::setNames(r$rows, vapply(r$rows, `[[`, "", "code_guid"))
    cols <- stats::setNames(r$columns, vapply(r$columns, `[[`, "", "key"))
    df <- data.frame(
      code_guid = vapply(r$cells, `[[`, "", "code_guid"),
      code_name = vapply(r$cells, function(c) rows[[c$code_guid]]$code_name, ""),
      code_path = vapply(r$cells, function(c) rows[[c$code_guid]]$code_path, ""),
      column_key = vapply(r$cells, `[[`, "", "column_key"),
      column_label = vapply(r$cells, function(c) cols[[c$column_key]]$label, ""),
      n_codings = vapply(r$cells, function(c) as.integer(c$n_codings), 0L),
      n_units = vapply(r$cells, function(c) as.integer(c$n_units), 0L),
      pct_row = vapply(r$cells, `[[`, 0, "pct_row"), pct_col = vapply(r$cells, `[[`, 0, "pct_col"),
      stringsAsFactors = FALSE)
    structure(df, r_call = r$r_call)
  })
}

#' Red de códigos
#'
#' @inheritParams qda_cooccurrence
#' @param include Tipos de arista: `"hierarchy"` (padre a hijo),
#'   `"cooccurrence"` y, desde la etapa B, `"relation"`. Por omisión los dos
#'   primeros.
#' @param min_weight Peso mínimo de una arista de coocurrencia; por omisión 1.
#' @param mode Modo de coocurrencia, como en [qda_cooccurrence()].
#' @return Lista con `nodes` (`id`, `code_guid`, `label`, `color`,
#'   `n_codings`, `parent_id`) y `edges` (`source`, `target`, `kind`,
#'   `weight`, `label`, `directed`), ambos `data.frame`. Sirve directamente
#'   para `igraph::graph_from_data_frame(red$edges, vertices = red$nodes)`.
#' @export
qda_network <- function(p = NULL, filter = NULL, include = c("hierarchy", "cooccurrence"), min_weight = 1L,
                        mode = "overlap") {
  with_con(p, function(con) {
    r <- network_impl(con, filter, include, min_weight, mode)
    to_df <- function(x, cols, proto) {
      if (!length(x)) return(proto)
      # Por columnas y no fila a fila: con 1.800 aristas, armar un data.frame
      # por arista tardaba 0,7 s.
      out <- lapply(stats::setNames(cols, cols), function(k) unlist(lapply(x, function(e) e[[k]] %||% NA)))
      as.data.frame(out, stringsAsFactors = FALSE)
    }
    nodes <- to_df(r$nodes, c("id", "code_guid", "label", "color", "n_codings", "parent_id"),
                   data.frame(id = character(), code_guid = character(), label = character(), color = character(),
                              n_codings = integer(), parent_id = character(), stringsAsFactors = FALSE))
    edges <- to_df(r$edges, c("source", "target", "kind", "weight", "label", "directed"),
                   data.frame(source = character(), target = character(), kind = character(), weight = numeric(),
                              label = character(), directed = logical(), stringsAsFactors = FALSE))
    structure(list(nodes = nodes, edges = edges), r_call = r$r_call)
  })
}

#' Frecuencia de palabras
#'
#' Cuenta palabras (secuencias de letras y números, en minúsculas) en el
#' texto completo de las fuentes o solo en lo codificado.
#'
#' @inheritParams qda_frequencies
#' @param scope `"sources"` (texto completo; el filtro usa fuentes, casos y
#'   variables) o `"codings"` (lo codificado que pasa el filtro, sin contar dos
#'   veces el texto superpuesto).
#' @param stopwords Palabras vacías que se omiten: `"es"`, `"en"` o `"none"`.
#' @param extra_stopwords Palabras adicionales que se omiten.
#' @param min_length Largo mínimo en caracteres; por omisión 3.
#' @param top Cuántas palabras devolver; 0 = todas. Por omisión 100.
#' @return `data.frame` con `word`, `n` y `n_sources`, ordenado de más a menos
#'   frecuente. El atributo `n_tokens` es el total de palabras contadas.
#' @export
qda_words <- function(p = NULL, filter = NULL, scope = "sources", stopwords = "es", extra_stopwords = NULL,
                      min_length = 3L, top = 100L) {
  with_con(p, function(con) {
    r <- words_impl(con, filter, scope, stopwords, extra_stopwords, min_length, top)
    structure(r$words, n_tokens = r$n_tokens, r_call = r$r_call)
  })
}

# Resultado de un método -> tabla para exportar.
export_table <- function(con, method, params) {
  m <- contract_method(method)
  errs <- validate_params(m, params)
  if (length(errs)) qda_abort("E_VALIDATION", paste(errs, collapse = "; "), list(errors = as.list(errs)))
  a <- params
  switch(method,
    "analysis.frequencies" = frequencies_impl(con, a$filter, a$group_by, a$variable_guid)$rows,
    "analysis.cooccurrence" = {
      r <- cooccurrence_impl(con, a$filter, a$mode, a$distance, FALSE)
      codes <- stats::setNames(r$codes, vapply(r$codes, `[[`, "", "code_guid"))
      data.frame(code_a = vapply(r$cells, `[[`, "", "code_a"),
                 code_a_path = vapply(r$cells, function(c) codes[[c$code_a]]$code_path, ""),
                 code_b = vapply(r$cells, `[[`, "", "code_b"),
                 code_b_path = vapply(r$cells, function(c) codes[[c$code_b]]$code_path, ""),
                 n = vapply(r$cells, `[[`, 0L, "n"), jaccard = vapply(r$cells, `[[`, 0, "jaccard"),
                 stringsAsFactors = FALSE)
    },
    "analysis.matrix" = {
      r <- matrix_impl(con, a$filter, a$columns, a$variable_guid)
      labels <- make.unique(vapply(r$columns, `[[`, "", "label"))
      keys <- vapply(r$columns, `[[`, "", "key")
      out <- data.frame(code_path = vapply(r$rows, `[[`, "", "code_path"), stringsAsFactors = FALSE, check.names = FALSE)
      guids <- vapply(r$rows, `[[`, "", "code_guid")
      cg <- vapply(r$cells, `[[`, "", "code_guid"); ck <- vapply(r$cells, `[[`, "", "column_key")
      nn <- vapply(r$cells, function(c) as.integer(c$n_codings), 0L)
      for (j in seq_along(keys)) out[[labels[j]]] <- nn[ck == keys[j]][match(guids, cg[ck == keys[j]])]
      out
    },
    "analysis.words" = words_impl(con, a$filter, a$scope, a$stopwords, a$extra_stopwords, a$min_length, a$top)$words,
    "segments.query" = segments_query(con, as_chr(a$code_guids), as_chr(a$source_guids), as_chr(a$users), a$text),
    qda_abort("E_VALIDATION", sprintf("Exportar %s a\u00fan no est\u00e1 disponible en esta versi\u00f3n del n\u00facleo", method),
              list(method = method)))
}

write_csv_utf8 <- function(df, path) {
  tmp <- tempfile(fileext = ".csv")
  on.exit(unlink(tmp))
  utils::write.csv(df, tmp, row.names = FALSE, na = "", fileEncoding = "UTF-8")
  # Con marca BOM para que Excel reconozca UTF-8.
  writeBin(c(as.raw(c(0xEF, 0xBB, 0xBF)), readBin(tmp, "raw", file.size(tmp))), path)
}

export_impl <- function(con, method, params, path, format) {
  if (!is.character(method) || length(method) != 1) qda_abort("E_VALIDATION", "'method' debe ser un texto", list(param = "method"))
  if (!method %in% c("analysis.frequencies", "analysis.cooccurrence", "analysis.matrix", "analysis.words",
                     "segments.query", "analysis.agreement"))
    qda_abort("E_VALIDATION", sprintf("No se puede exportar el m\u00e9todo %s", method), list(param = "method"))
  if (!isTRUE(format %in% c("csv", "xlsx"))) qda_abort("E_VALIDATION", "format debe ser csv o xlsx", list(param = "format"))
  check_string(path, "path")
  params <- params %||% structure(list(), names = character())
  if (is.list(params) && length(params) && is.null(names(params)))
    qda_abort("E_VALIDATION", "'params' debe ser un objeto con nombres", list(param = "params"))
  path <- path.expand(path)
  if (!grepl("^(/|[A-Za-z]:[/\\\\]|\\\\\\\\)", path)) {
    base <- DBI::dbGetInfo(con)$dbname
    path <- file.path(if (nzchar(base)) dirname(base) else getwd(), path)
  }
  dir <- dirname(path)
  if (!dir.exists(dir)) qda_abort("E_NOT_FOUND", sprintf("No existe la carpeta '%s'", dir), list(path = dir))
  df <- export_table(con, method, params)
  if (format == "csv") write_csv_utf8(df, path)
  else {
    if (requireNamespace("writexl", quietly = TRUE)) writexl::write_xlsx(df, path)
    else if (requireNamespace("openxlsx", quietly = TRUE)) openxlsx::write.xlsx(df, path)
    else qda_abort("E_MISSING_DEPENDENCY", "Para exportar a Excel falta el paquete 'writexl'",
                   list(dependency = "writexl", install = "install.packages(\"writexl\")"))
  }
  normalizePath(path, winslash = "/")
}

#' Exportar un análisis a CSV o Excel
#'
#' @inheritParams qda_frequencies
#' @param method Método del contrato: `"analysis.frequencies"`,
#'   `"analysis.cooccurrence"`, `"analysis.matrix"`, `"analysis.words"` o
#'   `"segments.query"`.
#' @param params Lista con los parámetros del método, por nombre, como en el
#'   contrato.
#' @param path Archivo de destino; una ruta relativa se toma desde la carpeta
#'   del proyecto. Se sobrescribe si existe.
#' @param format `"csv"` (UTF-8 con BOM, separado por comas) o `"xlsx"`
#'   (requiere el paquete 'writexl' u 'openxlsx').
#' @return La ruta completa del archivo escrito (invisible).
#' @export
qda_export <- function(p = NULL, method, params = list(), path, format = "csv") {
  with_con(p, function(con) invisible(export_impl(con, method, params, path, format)))
}

rpc_handlers_analisis <- list(
  "analysis.frequencies" = function(a) {
    r <- frequencies_impl(current_project()$con, a$filter, a$group_by, a$variable_guid)
    list(rows = df_rows(r$rows), r_call = r$r_call)
  },
  "analysis.cooccurrence" = function(a) cooccurrence_impl(current_project()$con, a$filter, a$mode, a$distance, a$include_pairs),
  "analysis.matrix" = function(a) matrix_impl(current_project()$con, a$filter, a$columns, a$variable_guid),
  "analysis.network" = function(a) network_impl(current_project()$con, a$filter, a$include, a$min_weight, a$mode),
  "analysis.words" = function(a) {
    r <- words_impl(current_project()$con, a$filter, a$scope, a$stopwords, a$extra_stopwords, a$min_length, a$top)
    list(words = df_rows(r$words), n_tokens = r$n_tokens, r_call = r$r_call)
  },
  "analysis.export" = function(a) list(path = export_impl(current_project()$con, a$method, a$params, a$path, a$format))
)
