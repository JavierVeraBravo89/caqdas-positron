# Mapas conceptuales y relaciones entre códigos (etapa B del contrato 0.2:
# graph.* y relation.*; M1 y M2). Tablas de la migración 003: graph,
# graph_vertex, graph_edge y code_relation.
#
# graph.save reemplaza el mapa completo (vértices y aristas) en una sola
# escritura: la interfaz guarda el lienzo tal como está. Los GUID de vértices
# y aristas los genera quien llama (la extensión), para que se mantengan
# entre guardados.

vertex_target_tables <- c(code = "code", source = "source", note = "note", case = "case", selection = "selection")
vertex_shapes <- c("rectangle", "ellipse", "note")

graphs_df <- function(con) {
  DBI::dbGetQuery(con,
    "SELECT g.guid, g.name, g.description,
            (SELECT COUNT(*) FROM graph_vertex v WHERE v.graph_guid = g.guid) AS n_vertices,
            g.created_at, g.modified_at
     FROM graph g WHERE g.deleted_at IS NULL ORDER BY g.name, g.created_at")
}

graph_obj <- function(con, guid) {
  g <- get_row(con, "graph", guid)
  v <- DBI::dbGetQuery(con, "SELECT guid, target_type, target_guid, label, x, y, color, shape
                             FROM graph_vertex WHERE graph_guid = ? ORDER BY guid",
                       params = list(guid))
  e <- DBI::dbGetQuery(con, "SELECT e.guid, e.from_vertex, e.to_vertex, e.label, e.directed,
                                    CASE WHEN r.deleted_at IS NULL THEN e.relation_guid END AS relation_guid
                             FROM graph_edge e LEFT JOIN code_relation r ON r.guid = e.relation_guid
                             WHERE e.graph_guid = ? ORDER BY e.guid", params = list(guid))
  Encoding(v$label) <- "UTF-8"
  Encoding(e$label) <- "UTF-8"
  vertices <- lapply(seq_len(nrow(v)), function(i)
    list(guid = v$guid[i], target_type = v$target_type[i], target_guid = nz(v$target_guid[i]),
         label = v$label[i], x = as.numeric(v$x[i]), y = as.numeric(v$y[i]), color = nz(v$color[i]),
         shape = v$shape[i]))
  edges <- lapply(seq_len(nrow(e)), function(i)
    list(guid = e$guid[i], from = e$from_vertex[i], to = e$to_vertex[i], label = nz(e$label[i]),
         directed = isTRUE(e$directed[i] == 1), relation_guid = nz(e$relation_guid[i])))
  list(guid = g$guid, name = g$name, description = g$description, vertices = vertices, edges = edges,
       created_by = g$created_by, created_at = g$created_at, modified_by = g$modified_by,
       modified_at = g$modified_at)
}

# Lista de elementos (objetos JSON o data.frame) -> lista de listas con nombre.
as_records <- function(x, arg) {
  if (is.null(x)) return(list())
  if (is.data.frame(x)) return(df_rows(x))
  if (!is.list(x) || (!is.null(names(x)) && all(nzchar(names(x)))))
    qda_abort("E_VALIDATION", sprintf("'%s' debe ser una lista de elementos o un data.frame", arg), list(param = arg))
  unname(x)
}

check_number <- function(x, arg) {
  if (!is.numeric(x) || length(x) != 1 || is.na(x) || !is.finite(x))
    qda_abort("E_VALIDATION", sprintf("'%s' debe ser un n\u00famero", arg), list(param = arg))
  as.numeric(x)
}

check_flag <- function(x, arg, default) {
  if (is.null(x)) return(default)
  if (!is.logical(x) || length(x) != 1 || is.na(x))
    qda_abort("E_VALIDATION", sprintf("'%s' debe ser TRUE o FALSE", arg), list(param = arg))
  x
}

# Destino vigente de un vértice; NULL si existe, error si no.
check_vertex_target <- function(con, type, guid, arg) {
  tbl <- vertex_target_tables[[type]]
  r <- get_row(con, tbl, guid)
  if (is.null(r) || (!is.null(r$deleted_at)))
    qda_abort("E_NOT_FOUND", sprintf("'%s': no existe %s %s", arg, type, guid), list(param = arg, guid = guid))
  invisible(r)
}

prepare_vertices <- function(con, vertices) {
  vertices <- as_records(vertices, "vertices")
  out <- vector("list", length(vertices))
  for (i in seq_along(vertices)) {
    v <- vertices[[i]]
    arg <- sprintf("vertices[%d]", i - 1L)
    if (!is.list(v)) qda_abort("E_VALIDATION", sprintf("'%s' debe ser un objeto", arg), list(param = arg))
    g <- v$guid %||% new_guid()
    check_guid(g, paste0(arg, ".guid"))
    type <- v$target_type %||% if (is.null(v$target_guid)) "free" else NA_character_
    if (!isTRUE(type %in% c(names(vertex_target_tables), "free")))
      qda_abort("E_VALIDATION", sprintf("'%s.target_type' debe ser code, source, note, case, selection o free", arg),
                list(param = paste0(arg, ".target_type")))
    tg <- v$target_guid
    if (length(tg) == 1 && is.na(tg)) tg <- NULL
    if (type == "free") {
      if (!is.null(tg)) qda_abort("E_VALIDATION", sprintf("'%s': un v\u00e9rtice libre no lleva target_guid", arg),
                                  list(param = paste0(arg, ".target_guid")))
    } else {
      check_guid(tg, paste0(arg, ".target_guid"))
      check_vertex_target(con, type, tg, paste0(arg, ".target_guid"))
    }
    label <- v$label %||% ""
    if (!is.character(label) || length(label) != 1 || is.na(label))
      qda_abort("E_VALIDATION", sprintf("'%s.label' debe ser un texto", arg), list(param = paste0(arg, ".label")))
    color <- v$color
    if (length(color) == 1 && is.na(color)) color <- NULL
    check_color(color, paste0(arg, ".color"))
    shape <- v$shape %||% "rectangle"
    if (!isTRUE(shape %in% vertex_shapes))
      qda_abort("E_VALIDATION", sprintf("'%s.shape' debe ser rectangle, ellipse o note", arg),
                list(param = paste0(arg, ".shape")))
    out[[i]] <- list(guid = g, target_type = type, target_guid = tg, label = enc2utf8(label),
                     x = check_number(v$x %||% 0, paste0(arg, ".x")), y = check_number(v$y %||% 0, paste0(arg, ".y")),
                     color = if (is.null(color)) NULL else tolower(color), shape = shape)
  }
  ids <- vapply(out, `[[`, "", "guid")
  if (anyDuplicated(ids))
    qda_abort("E_VALIDATION", sprintf("V\u00e9rtice repetido: %s", ids[anyDuplicated(ids)]), list(param = "vertices"))
  out
}

prepare_edges <- function(con, edges, vertex_ids) {
  edges <- as_records(edges, "edges")
  out <- vector("list", length(edges))
  for (i in seq_along(edges)) {
    e <- edges[[i]]
    arg <- sprintf("edges[%d]", i - 1L)
    if (!is.list(e)) qda_abort("E_VALIDATION", sprintf("'%s' debe ser un objeto", arg), list(param = arg))
    g <- e$guid %||% new_guid()
    check_guid(g, paste0(arg, ".guid"))
    for (end in c("from", "to")) {
      check_guid(e[[end]], paste0(arg, ".", end))
      if (!e[[end]] %in% vertex_ids)
        qda_abort("E_VALIDATION", sprintf("'%s.%s' no es un v\u00e9rtice de este mapa", arg, end),
                  list(param = paste0(arg, ".", end), guid = e[[end]]))
    }
    label <- e$label
    if (length(label) == 1 && is.na(label)) label <- NULL
    check_string(label, paste0(arg, ".label"), allow_null = TRUE, allow_empty = TRUE)
    if (!is.null(label) && !nzchar(trimws(label))) label <- NULL
    rel <- e$relation_guid
    if (length(rel) == 1 && is.na(rel)) rel <- NULL
    if (!is.null(rel)) live_row(con, "code_relation", rel, "la relaci\u00f3n", paste0(arg, ".relation_guid"))
    out[[i]] <- list(guid = g, from = e$from, to = e$to, label = if (is.null(label)) NULL else enc2utf8(label),
                     directed = check_flag(e$directed, paste0(arg, ".directed"), TRUE), relation_guid = rel)
  }
  ids <- vapply(out, `[[`, "", "guid")
  if (anyDuplicated(ids))
    qda_abort("E_VALIDATION", sprintf("Arista repetida: %s", ids[anyDuplicated(ids)]), list(param = "edges"))
  out
}

#' Mapas conceptuales del proyecto
#'
#' @param p `NULL` (el proyecto abierto), una ruta o el resultado de
#'   [qda_open()].
#' @return `data.frame` con `guid`, `name`, `description`, `n_vertices`,
#'   `created_at` y `modified_at`.
#' @export
qda_graphs <- function(p = NULL) with_con(p, graphs_df)

#' Un mapa conceptual con sus vértices y aristas
#'
#' @param guid GUID del mapa.
#' @inheritParams qda_graphs
#' @return Lista con la forma `Graph` del contrato: `vertices` (cada uno con
#'   `guid`, `target_type`, `target_guid`, `label`, `x`, `y`, `color`, `shape`)
#'   y `edges` (`guid`, `from`, `to`, `label`, `directed`, `relation_guid`).
#' @export
qda_graph <- function(guid, p = NULL) {
  with_con(p, function(con) {
    live_row(con, "graph", guid, "el mapa")
    graph_obj(con, guid)
  })
}

#' Guardar un mapa conceptual completo
#'
#' Crea un mapa nuevo (sin `guid`, o con un `guid` que no existe) o reemplaza
#' todos los vértices y aristas de uno existente.
#'
#' @param name Nombre del mapa.
#' @param vertices Lista de vértices o `data.frame`. Cada vértice lleva
#'   `target_type` (`code`, `source`, `note`, `case`, `selection` o `free`),
#'   `target_guid` (`NULL` en los libres), `label`, `x`, `y` y, opcionales,
#'   `guid`, `color` (`#RRGGBB`) y `shape` (`rectangle`, `ellipse`, `note`).
#' @param edges Lista de aristas o `data.frame` con `from` y `to` (GUID de
#'   vértices de este mapa) y, opcionales, `guid`, `label`, `directed` y
#'   `relation_guid` (una relación de [qda_relation_save()]).
#' @param description Descripción. Si se omite al actualizar, no cambia.
#' @param guid GUID del mapa.
#' @return El mapa guardado (forma `Graph` del contrato).
#' @export
qda_graph_save <- function(name, vertices = list(), edges = list(), description = NULL, guid = NULL) {
  p <- current_project()
  con <- p$con
  check_string(name, "name")
  check_string(description, "description", allow_null = TRUE, allow_empty = TRUE)
  if (!is.null(guid)) check_guid(guid, "guid")
  old <- if (is.null(guid)) NULL else get_row(con, "graph", guid)
  if (!is.null(old) && !is.null(old$deleted_at))
    qda_abort("E_CONFLICT", sprintf("El mapa %s fue borrado", guid), list(guid = guid))
  g <- guid %||% new_guid()
  vs <- prepare_vertices(con, vertices)
  vids <- vapply(vs, `[[`, "", "guid")
  es <- prepare_edges(con, edges, vids)
  # Un GUID de vértice o arista no puede pertenecer a otro mapa.
  for (tbl in c("graph_vertex", "graph_edge")) {
    ids <- if (tbl == "graph_vertex") vids else vapply(es, `[[`, "", "guid")
    if (!length(ids)) next
    other <- DBI::dbGetQuery(con, sprintf("SELECT guid FROM %s WHERE graph_guid <> ? AND guid IN (%s)", tbl,
                                          paste(rep("?", length(ids)), collapse = ", ")),
                             params = c(list(g), as.list(ids)))
    if (nrow(other))
      qda_abort("E_CONFLICT", sprintf("El elemento %s ya pertenece a otro mapa", other$guid[1]), list(guid = other$guid[1]))
  }
  desc <- if (missing(description) && !is.null(old)) old$description else description
  write_tx(function(ctx) {
    before <- if (!is.null(old)) graph_obj(ctx$con, g)
    if (is.null(old)) {
      DBI::dbExecute(ctx$con,
        "INSERT INTO graph (guid, name, description, created_by, created_at, modified_by, modified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
        params = list(g, enc2utf8(name), desc %||% NA_character_, ctx$user, ctx$now, ctx$user, ctx$now))
    } else {
      DBI::dbExecute(ctx$con, "UPDATE graph SET name = ?, description = ?, modified_by = ?, modified_at = ? WHERE guid = ?",
                     params = list(enc2utf8(name), desc %||% NA_character_, ctx$user, ctx$now, g))
      DBI::dbExecute(ctx$con, "DELETE FROM graph_edge WHERE graph_guid = ?", params = list(g))
      DBI::dbExecute(ctx$con, "DELETE FROM graph_vertex WHERE graph_guid = ?", params = list(g))
    }
    for (v in vs)
      DBI::dbExecute(ctx$con,
        "INSERT INTO graph_vertex (guid, graph_guid, target_type, target_guid, label, x, y, color, shape)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params = list(v$guid, g, v$target_type, v$target_guid %||% NA_character_, v$label, v$x, v$y,
                      v$color %||% NA_character_, v$shape))
    for (e in es)
      DBI::dbExecute(ctx$con,
        "INSERT INTO graph_edge (guid, graph_guid, from_vertex, to_vertex, label, directed, relation_guid)
         VALUES (?, ?, ?, ?, ?, ?, ?)",
        params = list(e$guid, g, e$from, e$to, e$label %||% NA_character_, as.integer(e$directed),
                      e$relation_guid %||% NA_character_))
    log_change(ctx, "graph", g, if (is.null(old)) "create" else "update", before = before,
               after = graph_obj(ctx$con, g))
  }, p)
  graph_obj(con, g)
}

#' Borrar un mapa conceptual
#'
#' Borrado lógico: los códigos, memos y relaciones que aparecían en el mapa
#' no se tocan.
#' @param guid GUID del mapa.
#' @return `TRUE` (invisible).
#' @export
qda_graph_delete <- function(guid) {
  p <- current_project()
  old <- live_row(p$con, "graph", guid, "el mapa")
  write_tx(function(ctx) {
    DBI::dbExecute(ctx$con, "UPDATE graph SET deleted_at = ?, modified_by = ?, modified_at = ? WHERE guid = ?",
                   params = list(ctx$now, ctx$user, ctx$now, guid))
    log_change(ctx, "graph", guid, "delete", before = old)
  }, p)
  invisible(TRUE)
}

# Relaciones vigentes: la relación y sus dos códigos están vigentes.
relations_df <- function(con, code_guid = NULL) {
  sql <- "SELECT r.guid, r.from_code, r.to_code, r.type, r.directed, r.description,
                 (SELECT COUNT(DISTINCT e.graph_guid) FROM graph_edge e JOIN graph g ON g.guid = e.graph_guid
                  WHERE e.relation_guid = r.guid AND g.deleted_at IS NULL) AS n_graphs,
                 r.created_at, r.modified_at
          FROM code_relation r
          JOIN code a ON a.guid = r.from_code AND a.deleted_at IS NULL
          JOIN code b ON b.guid = r.to_code AND b.deleted_at IS NULL
          WHERE r.deleted_at IS NULL"
  params <- list()
  if (!is.null(code_guid)) {
    sql <- paste(sql, "AND (r.from_code = ? OR r.to_code = ?)")
    params <- list(code_guid, code_guid)
  }
  sql <- paste(sql, "ORDER BY a.name, r.type, b.name")
  df <- dbq(con, sql, if (length(params)) params)
  Encoding(df$type) <- "UTF-8"
  df$directed <- df$directed == 1
  df$n_graphs <- as.integer(df$n_graphs)
  df
}

relation_obj <- function(df, i) {
  list(guid = df$guid[i], from_code = df$from_code[i], to_code = df$to_code[i], type = df$type[i],
       directed = isTRUE(df$directed[i]), description = nz(df$description[i]), n_graphs = df$n_graphs[i])
}

relation_by_guid <- function(con, guid) {
  df <- relations_df(con)
  i <- match(guid, df$guid)
  if (is.na(i)) qda_abort("E_NOT_FOUND", sprintf("No existe la relaci\u00f3n %s", guid), list(guid = guid))
  relation_obj(df, i)
}

#' Relaciones con nombre entre códigos
#'
#' @param code_guid Si se indica, solo las relaciones en que participa ese
#'   código (como origen o destino).
#' @inheritParams qda_graphs
#' @return `data.frame` con `guid`, `from_code`, `to_code`, `type`,
#'   `directed`, `description`, `n_graphs` (mapas vigentes que la usan),
#'   `created_at` y `modified_at`.
#' @export
qda_relations <- function(code_guid = NULL, p = NULL) {
  with_con(p, function(con) {
    if (!is.null(code_guid)) live_row(con, "code", code_guid, "el c\u00f3digo", "code_guid")
    relations_df(con, code_guid)
  })
}

#' Crear o actualizar una relación entre códigos
#'
#' Una relación dice cómo se vinculan dos códigos: «es parte de», «causa»,
#' «contradice», «se asocia con» u otro texto libre. Aparece en
#' [qda_network()] con `include = "relation"` y puede dibujarse en un mapa.
#' Al cambiar el tipo o la dirección, las flechas de los mapas que la usan se
#' actualizan.
#'
#' @param from_code,to_code GUID de los códigos (distintos).
#' @param type Tipo de relación (texto libre no vacío).
#' @param directed `TRUE` (por omisión) si va de `from_code` a `to_code`.
#' @param description Descripción. Si se omite al actualizar, no cambia.
#' @param guid GUID; si existe se actualiza, si no se crea con ese GUID.
#' @return La relación (forma `CodeRelation` del contrato).
#' @export
qda_relation_save <- function(from_code, to_code, type, directed = NULL, description = NULL, guid = NULL) {
  p <- current_project()
  con <- p$con
  live_row(con, "code", from_code, "el c\u00f3digo", "from_code")
  live_row(con, "code", to_code, "el c\u00f3digo", "to_code")
  if (identical(from_code, to_code))
    qda_abort("E_VALIDATION", "Una relaci\u00f3n une dos c\u00f3digos distintos", list(param = "to_code"))
  check_string(type, "type")
  type <- enc2utf8(trimws(type))
  check_string(description, "description", allow_null = TRUE, allow_empty = TRUE)
  if (!is.null(guid)) check_guid(guid, "guid")
  old <- if (is.null(guid)) NULL else get_row(con, "code_relation", guid)
  if (!is.null(old) && !is.null(old$deleted_at))
    qda_abort("E_CONFLICT", sprintf("La relaci\u00f3n %s fue borrada", guid), list(guid = guid))
  dir <- check_flag(directed, "directed", if (is.null(old)) TRUE else old$directed == 1)
  desc <- if (missing(description) && !is.null(old)) old$description else description
  dup <- DBI::dbGetQuery(con, "SELECT guid FROM code_relation WHERE from_code = ? AND to_code = ? AND type = ?
                               AND deleted_at IS NULL", params = list(from_code, to_code, type))
  dup <- dup[!dup$guid %in% guid, , drop = FALSE]
  if (nrow(dup)) qda_abort("E_CONFLICT", "Ya existe esa relaci\u00f3n entre esos c\u00f3digos",
                           list(existing_guid = dup$guid[1]))
  g <- guid %||% new_guid()
  if (!is.null(old) && identical(old$from_code, from_code) && identical(old$to_code, to_code) &&
      identical(old$type, type) && identical(old$directed == 1, dir) && identical(old$description, desc))
    return(relation_by_guid(con, g))
  write_tx(function(ctx) {
    if (is.null(old)) {
      DBI::dbExecute(ctx$con,
        "INSERT INTO code_relation (guid, from_code, to_code, type, directed, description,
                                    created_by, created_at, modified_by, modified_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        params = list(g, from_code, to_code, type, as.integer(dir), desc %||% NA_character_,
                      ctx$user, ctx$now, ctx$user, ctx$now))
      log_change(ctx, "code_relation", g, "create", after = get_row(ctx$con, "code_relation", g))
    } else {
      DBI::dbExecute(ctx$con,
        "UPDATE code_relation SET from_code = ?, to_code = ?, type = ?, directed = ?, description = ?,
                                  modified_by = ?, modified_at = ? WHERE guid = ?",
        params = list(from_code, to_code, type, as.integer(dir), desc %||% NA_character_, ctx$user, ctx$now, g))
      # Las flechas de los mapas que dibujan esta relación la siguen.
      DBI::dbExecute(ctx$con, "UPDATE graph_edge SET label = ?, directed = ? WHERE relation_guid = ?",
                     params = list(type, as.integer(dir), g))
      log_change(ctx, "code_relation", g, "update", before = old, after = get_row(ctx$con, "code_relation", g))
    }
  }, p)
  relation_by_guid(con, g)
}

#' Borrar una relación entre códigos
#'
#' Borrado lógico. Las flechas de los mapas que la dibujaban quedan como
#' flechas simples, con su etiqueta.
#' @param guid GUID de la relación.
#' @return `TRUE` (invisible).
#' @export
qda_relation_delete <- function(guid) {
  p <- current_project()
  old <- live_row(p$con, "code_relation", guid, "la relaci\u00f3n")
  write_tx(function(ctx) {
    DBI::dbExecute(ctx$con, "UPDATE code_relation SET deleted_at = ?, modified_by = ?, modified_at = ? WHERE guid = ?",
                   params = list(ctx$now, ctx$user, ctx$now, guid))
    DBI::dbExecute(ctx$con, "UPDATE graph_edge SET relation_guid = NULL WHERE relation_guid = ?", params = list(guid))
    log_change(ctx, "code_relation", guid, "delete", before = old)
  }, p)
  invisible(TRUE)
}

# Aristas de tipo relation para analysis.network (entre códigos del conjunto).
relation_network_edges <- function(con, set) {
  df <- relations_df(con)
  df <- df[df$from_code %in% set & df$to_code %in% set, , drop = FALSE]
  lapply(seq_len(nrow(df)), function(i)
    list(source = df$from_code[i], target = df$to_code[i], kind = "relation", weight = 1,
         label = df$type[i], directed = isTRUE(df$directed[i])))
}

rpc_handlers_mapas <- list(
  "graph.list" = function(a) {
    df <- graphs_df(current_project()$con)
    list(graphs = lapply(seq_len(nrow(df)), function(i)
      list(guid = df$guid[i], name = df$name[i], n_vertices = as.integer(df$n_vertices[i]),
           modified_at = df$modified_at[i])))
  },
  "graph.get" = function(a) list(graph = qda_graph(a$guid)),
  "graph.save" = function(a) {
    args <- list(name = a$name, vertices = a$vertices, edges = a$edges, guid = a$guid)
    if ("description" %in% names(a)) args["description"] <- list(a$description)
    list(graph = do.call(qda_graph_save, args))
  },
  "graph.delete" = function(a) { qda_graph_delete(a$guid); list(removed = a$guid) },
  "relation.list" = function(a) {
    df <- qda_relations(a$code_guid)
    list(relations = lapply(seq_len(nrow(df)), function(i) relation_obj(df, i)))
  },
  "relation.save" = function(a) {
    args <- list(from_code = a$from_code, to_code = a$to_code, type = a$type, directed = a$directed, guid = a$guid)
    if ("description" %in% names(a)) args["description"] <- list(a$description)
    list(relation = do.call(qda_relation_save, args))
  },
  "relation.delete" = function(a) { qda_relation_delete(a$guid); list(removed = a$guid) }
)
