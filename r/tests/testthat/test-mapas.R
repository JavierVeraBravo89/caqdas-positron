# Mapas conceptuales y relaciones entre códigos (contrato 0.2, etapa B: M1 y M2).

g4 <- function() replicate(4, codifica:::new_guid())

test_that("relaciones: crear, listar, evitar duplicados y actualizar", {
  local_ref_project()
  a <- code_guid("Olvido"); b <- code_guid("Rutinas y recordatorios")
  r <- qda_relation_save(a, b, "causa")
  expect_true(r$directed)
  expect_equal(r$n_graphs, 0L)
  expect_error(qda_relation_save(a, b, "causa"), class = "E_CONFLICT")
  expect_error(qda_relation_save(a, a, "causa"), class = "E_VALIDATION")
  expect_error(qda_relation_save(a, b, "  "), class = "E_VALIDATION")
  expect_error(qda_relation_save(a, "ffffffff-ffff-4fff-8fff-ffffffffffff", "x"), class = "E_NOT_FOUND")
  rev <- qda_project()$revision
  same <- qda_relation_save(a, b, "causa", guid = r$guid)
  expect_equal(qda_project()$revision, rev)
  r2 <- qda_relation_save(a, b, "es parte de", directed = FALSE, description = "nota", guid = r$guid)
  expect_false(r2$directed)
  expect_equal(r2$description, "nota")
  expect_equal(nrow(qda_relations()), 1L)
  expect_equal(nrow(qda_relations(code_guid("Emociones"))), 0L)
  res <- rpc("relation.list", list(code_guid = a))
  expect_length(qda_validate_result("relation.list", res$result), 0)
  expect_equal(res$result$relations[[1]]$type, "es parte de")
})

test_that("relaciones con tildes y la red las muestra", {
  local_ref_project()
  a <- code_guid("Olvido"); b <- code_guid("Rutinas y recordatorios")
  qda_relation_save(a, b, "se contrarresta con", directed = TRUE)
  net <- qda_network(filter = list(code_guids = c(a, b)), include = "relation")
  rel <- net$edges[net$edges$kind == "relation", ]
  expect_equal(nrow(rel), 1L)
  expect_equal(rel$source, a)
  expect_equal(rel$label, "se contrarresta con")
  expect_true(rel$directed)
  expect_match(attr(net, "r_call"), "include = \"relation\"", fixed = TRUE)
  net2 <- qda_network(filter = list(code_guids = c(a, b)))
  expect_false(any(net2$edges$kind == "relation"))
  res <- rpc("analysis.network", list(include = list("hierarchy", "relation")))
  expect_length(qda_validate_result("analysis.network", res$result), 0)
  r <- qda_relation_save(a, code_guid("Emociones"), "contradice")
  expect_equal(qda_relations(a)$type, c("contradice", "se contrarresta con"))
})

test_that("mapas: guardar, leer, reemplazar y borrar", {
  local_ref_project()
  a <- code_guid("Olvido"); b <- code_guid("Rutinas y recordatorios")
  rel <- qda_relation_save(a, b, "causa")
  v <- g4()
  verts <- list(
    list(guid = v[1], target_type = "code", target_guid = a, label = "Olvido", x = 10, y = 20, color = "#FF0000"),
    list(guid = v[2], target_type = "code", target_guid = b, label = "Rutinas", x = 200, y = 20),
    list(guid = v[3], target_type = "source", target_guid = source_guid("E01.txt"), label = "E01", x = 10, y = 200,
         shape = "ellipse"),
    list(guid = v[4], target_type = "free", label = "Idea suelta ñ", x = 200.5, y = 200, shape = "note"))
  edges <- list(list(from = v[1], to = v[2], label = "causa", relation_guid = rel$guid),
                list(from = v[3], to = v[1], directed = FALSE))
  g <- qda_graph_save("Mapa 1", verts, edges, description = "Primero")
  expect_length(g$vertices, 4)
  expect_length(g$edges, 2)
  expect_equal(g$vertices[[which(vapply(g$vertices, `[[`, "", "guid") == v[1])]]$color, "#ff0000")
  expect_equal(qda_relations()$n_graphs, 1L)
  gs <- qda_graphs()
  expect_equal(gs$name, "Mapa 1")
  expect_equal(gs$n_vertices, 4L)
  res <- rpc("graph.get", list(guid = g$guid))
  expect_length(qda_validate_result("graph.get", res$result), 0)
  vv <- res$result$graph$vertices
  free <- vv[[which(vapply(vv, `[[`, "", "target_type") == "free")]]
  expect_null(free$target_guid)
  expect_equal(free$label, "Idea suelta ñ")
  expect_length(qda_validate_result("graph.list", rpc("graph.list")$result), 0)

  # Reemplazo: se quita un vértice y su arista; la descripción se conserva.
  g2 <- qda_graph_save("Mapa 1 bis", verts[1:2], edges[1], guid = g$guid)
  expect_equal(g2$description, "Primero")
  expect_length(g2$vertices, 2)
  expect_length(g2$edges, 1)
  expect_equal(g2$edges[[1]]$relation_guid, rel$guid)

  # Cambiar la relación actualiza la flecha; borrarla la deja como flecha simple.
  qda_relation_save(a, b, "causa fuerte", directed = FALSE, guid = rel$guid)
  e <- qda_graph(g$guid)$edges[[1]]
  expect_equal(e$label, "causa fuerte")
  expect_false(e$directed)
  qda_relation_delete(rel$guid)
  e <- qda_graph(g$guid)$edges[[1]]
  expect_null(e$relation_guid)
  expect_equal(e$label, "causa fuerte")

  qda_graph_delete(g$guid)
  expect_equal(nrow(qda_graphs()), 0L)
  expect_error(qda_graph(g$guid), class = "E_NOT_FOUND")
  expect_error(qda_graph_save("x", list(), list(), guid = g$guid), class = "E_CONFLICT")
  log <- DBI::dbGetQuery(qda_project_con(), "SELECT entity, operation FROM change_log WHERE entity = 'graph'")
  expect_equal(log$operation, c("create", "update", "delete"))
})

test_that("mapas: validaciones", {
  local_ref_project()
  a <- code_guid("Olvido")
  v <- g4()
  ok <- list(guid = v[1], target_type = "code", target_guid = a, label = "A", x = 0, y = 0)
  expect_error(qda_graph_save("m", list(modifyList(ok, list(target_type = "planeta")))), class = "E_VALIDATION")
  expect_error(qda_graph_save("m", list(modifyList(ok, list(target_guid = "ffffffff-ffff-4fff-8fff-ffffffffffff")))),
               class = "E_NOT_FOUND")
  expect_error(qda_graph_save("m", list(list(guid = v[2], target_type = "free", target_guid = a, label = "x", x = 0, y = 0))),
               class = "E_VALIDATION")
  expect_error(qda_graph_save("m", list(modifyList(ok, list(color = "rojo")))), class = "E_VALIDATION")
  expect_error(qda_graph_save("m", list(modifyList(ok, list(shape = "star")))), class = "E_VALIDATION")
  expect_error(qda_graph_save("m", list(ok, ok)), class = "E_VALIDATION")
  expect_error(qda_graph_save("m", list(ok), list(list(from = v[1], to = v[3]))), class = "E_VALIDATION")
  expect_error(qda_graph_save("", list(ok)), class = "E_VALIDATION")
  g <- qda_graph_save("m", list(ok))
  # El mismo vértice no puede estar en otro mapa.
  expect_error(qda_graph_save("otro", list(ok)), class = "E_CONFLICT")
  # Un código borrado sigue en el mapa; la interfaz lo muestra como ausente.
  qda_code_delete(a)
  expect_equal(qda_graph(g$guid)$vertices[[1]]$target_guid, a)
  expect_equal(nrow(qda_relations()), 0L)
})

test_that("mapas desde data.frame y en otro proyecto en solo lectura", {
  f <- local_ref_project()
  a <- code_guid("Olvido"); b <- code_guid("Emociones")
  v <- g4()
  vd <- data.frame(guid = v[1:2], target_type = "code", target_guid = c(a, b), label = c("A", "B"),
                   x = c(0, 100), y = c(0, 0), stringsAsFactors = FALSE)
  ed <- data.frame(from = v[1], to = v[2], label = "se asocia con", stringsAsFactors = FALSE)
  g <- qda_graph_save("Desde R", vd, ed)
  expect_length(g$edges, 1)
  qda_close()
  expect_equal(qda_graphs(f)$name, "Desde R")
  expect_length(qda_graph(g$guid, f)$vertices, 2)
})

test_that("la migración 003 conserva los memos y acepta memos de mapas", {
  local_ref_project()
  con <- qda_project_con()
  expect_equal(codifica:::schema_version(con), codifica:::latest_schema_version())
  expect_true(DBI::dbExistsTable(con, "note_link"))
  expect_equal(nrow(DBI::dbGetQuery(con, "PRAGMA foreign_key_check")), 0L)
  expect_equal(DBI::dbGetQuery(con, "PRAGMA foreign_keys")[[1]], 1L)
})

test_that("un proyecto de esquema 1 migra a 003 sin perder memos y admite memos de mapas", {
  f <- withr::local_tempfile(fileext = ".qda")
  file.copy(test_path("fixtures", "referencia-v1.qda"), f)
  raw <- DBI::dbConnect(RSQLite::SQLite(), f)
  expect_equal(DBI::dbGetQuery(raw, "PRAGMA user_version")[[1]], 1L)
  u <- DBI::dbGetQuery(raw, 'SELECT guid FROM "user" LIMIT 1')$guid
  ng <- "11111111-1111-4111-8111-111111111111"
  DBI::dbExecute(raw, "INSERT INTO note (guid, title, text, created_by, created_at, modified_by, modified_at)
                       VALUES (?, 'Memo previo', 'texto', ?, '2026-01-01T00:00:00Z', ?, '2026-01-01T00:00:00Z')",
                 params = list(ng, u, u))
  DBI::dbExecute(raw, "INSERT INTO note_link (note_guid, target_type, target_guid) SELECT ?, 'code', guid FROM code WHERE name = 'Olvido'",
                 params = list(ng))
  before <- DBI::dbGetQuery(raw, "SELECT note_guid, target_type, target_guid FROM note_link ORDER BY 1, 3")
  DBI::dbDisconnect(raw)
  expect_gt(nrow(before), 0L)
  qda_open(f, "Ana")
  withr::defer(qda_close())
  con <- qda_project_con()
  expect_equal(codifica:::schema_version(con), codifica:::latest_schema_version())
  expect_equal(DBI::dbGetQuery(con, "PRAGMA foreign_keys")[[1]], 1L)
  expect_equal(nrow(DBI::dbGetQuery(con, "PRAGMA foreign_key_check")), 0L)
  expect_equal(DBI::dbGetQuery(con, "SELECT note_guid, target_type, target_guid FROM note_link ORDER BY 1, 3"), before)
  g <- qda_graph_save("Mapa", list(list(target_type = "code", target_guid = code_guid("Olvido"), label = "O", x = 0, y = 0)))
  n <- qda_note_save("Sobre el mapa", "texto", targets = list(list(type = "graph", guid = g$guid)))
  expect_equal(n$targets[[1]]$type, "graph")
  # La referencia de coding a selection sigue apuntando a la tabla nueva.
  expect_false(any(grepl("selection_old|_new", DBI::dbGetQuery(con, "SELECT sql FROM sqlite_master WHERE sql IS NOT NULL")$sql)))
})
