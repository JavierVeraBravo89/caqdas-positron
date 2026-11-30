# Mide velocidad, respaldo y recuperación de Codifica con un corpus grande.
# Uso: Rscript medir.R <carpeta-corpus> <carpeta-trabajo> [codificaciones_por_entrevista=80]
suppressPackageStartupMessages(library(codifica))
args <- commandArgs(trailingOnly = TRUE)
corpus <- normalizePath(args[1]); work <- args[2]
por_fuente <- if (length(args) >= 3) as.integer(args[3]) else 80L
dir.create(work, showWarnings = FALSE, recursive = TRUE); work <- normalizePath(work)
set.seed(7)
res <- data.frame(paso = character(), segundos = numeric(), nota = character(), stringsAsFactors = FALSE)
tm <- function(paso, expr, nota = "") {
  t0 <- proc.time()[["elapsed"]]; v <- force(expr); s <- proc.time()[["elapsed"]] - t0
  res[nrow(res) + 1, ] <<- list(paso, round(s, 3), nota)
  cat(sprintf("%-45s %8.3f s  %s\n", paso, s, nota)); invisible(v)
}
f <- file.path(work, "grande.qda"); unlink(paste0(f, c("", "-wal", "-shm"))); unlink(file.path(work, "grande-respaldos"), recursive = TRUE)
tm("crear proyecto", qda_create(f, "Proyecto grande", "Ana"))
txt <- sort(list.files(corpus, "\\.txt$", full.names = TRUE))
imp <- tm("importar fuentes", qda_import_text(txt), sprintf("%d archivos, %.1f MB", length(txt), sum(file.size(txt)) / 2^20))
src <- qda_sources()

# Libro de códigos: 10 temas x 8 subcódigos
temas <- c("acceso", "familia", "trabajo", "tratamiento", "emociones", "barrio", "dinero", "informacion", "tiempo", "cuerpo")
codes <- tm("crear 90 códigos", {
  out <- list()
  for (t in temas) {
    pa <- qda_code_add(t)
    out[[t]] <- pa$guid
    for (k in 1:8) out[[paste0(t, k)]] <- qda_code_add(paste(t, k), parent_guid = pa$guid)$guid
  }
  out
})
hojas <- unlist(codes[grepl("[0-9]$", names(codes))])

# Casos y variables
cs <- read.csv(file.path(corpus, "casos.csv"), stringsAsFactors = FALSE, encoding = "UTF-8")
tm("casos, variables y valores", {
  vg <- list(edad = qda_variable_save("edad", "Integer")$guid, sexo = qda_variable_save("sexo", "Text")$guid,
             comuna = qda_variable_save("comuna", "Text")$guid, grupo = qda_variable_save("grupo", "Text")$guid)
  vals <- list()
  for (i in seq_len(nrow(cs))) {
    sg <- src$guid[match(paste0(cs$caso[i], ".txt"), src$name)]
    if (is.na(sg)) next
    cg <- qda_case_save(cs$caso[i])$guid
    qda_case_assign(cg, add = sg)
    for (v in names(vg)) vals[[length(vals) + 1]] <- list(variable_guid = vg[[v]], target_type = "case", target_guid = cg, value = cs[[v]][i])
  }
  qda_variable_set_values(vals)
  vg
}) -> vg

# Codificación: tramos en párrafos de la participante
t_add <- numeric()
tm("codificar tramos", {
  for (i in seq_len(nrow(src))) {
    s <- qda_source(src$guid[i]); x <- s$text
    cp <- utf8ToInt(x)
    nl <- which(cp == 10L)
    starts <- c(0L, nl)                      # posiciones 0-based de inicio de línea
    ends <- c(nl - 1L, length(cp))
    largo <- ends - starts
    cand <- which(largo > 120)
    pick <- sample(cand, min(por_fuente, length(cand)))
    for (k in pick) {
      a <- starts[k] + sample(0:40, 1); b <- min(ends[k], a + sample(60:400, 1))
      t0 <- proc.time()[["elapsed"]]
      qda_coding_add(src$guid[i], a, b, sample(hojas, 1))
      t_add <- c(t_add, proc.time()[["elapsed"]] - t0)
      # Un tercio de los tramos lleva un segundo código, en el mismo tramo o
      # en uno que se superpone, como en una codificación real.
      if (runif(1) < 1 / 3) {
        a2 <- if (runif(1) < .5) a else a + sample(0:30, 1)
        qda_coding_add(src$guid[i], a2, max(a2 + 20L, b - sample(0:40, 1)), sample(hojas, 1))
      }
    }
  }
}, "")
res$nota[nrow(res)] <- sprintf("%d llamadas; por llamada mediana %.1f ms, p95 %.1f ms, máx %.1f ms",
  length(t_add), 1000 * median(t_add), 1000 * quantile(t_add, .95), 1000 * max(t_add))
cat("   ", res$nota[nrow(res)], "\n")

tm("100 memos", for (k in 1:100) qda_note_save(paste("Memo analítico", k, strrep("texto ", 50)), targets = list(list(type = "code", guid = sample(hojas, 1)))))

# Consultas
tm("listar fuentes", qda_sources())
tm("abrir una fuente (texto completo)", qda_source(src$guid[1]))
tm("árbol de códigos", qda_codes(tree = TRUE))
seg <- tm("tabla de segmentos completa", qda_segments())
res$nota[nrow(res)] <- sprintf("%d filas", nrow(seg))
res$nota[grepl("^codificar", res$paso)] <- paste0(res$nota[grepl("^codificar", res$paso)], sprintf("; %d codificaciones en total", nrow(seg)))
tm("buscar 'la pena'", qda_search("la pena")) -> b
res$nota[nrow(res)] <- sprintf("%d coincidencias", nrow(b))
tm("buscar 'pena' sin mayúsculas", qda_search("PENA", ignore_case = TRUE))
tm("frecuencias", qda_frequencies())
tm("frecuencias por variable sexo", qda_frequencies(group_by = "variable", variable_guid = vg$sexo))
tm("co-ocurrencia (superposición)", qda_cooccurrence())
tm("co-ocurrencia (proximidad 200)", qda_cooccurrence(mode = "proximity", distance = 200))
tm("matriz código x fuente", qda_matrix())
tm("matriz código x caso", qda_matrix(columns = "case"))
tm("red jerarquía + co-ocurrencia", qda_network())
tm("palabras frecuentes (fuentes)", qda_words())
tm("palabras frecuentes (codificaciones)", qda_words(scope = "codings"))
tm("cambios desde revisión 0", qda_changes(0))
tm("sync a globalenv", qda_sync())
tm("exportar segmentos a CSV", qda_export(method = "segments.query", path = file.path(work, "segmentos.csv")))
tm("exportar matriz a xlsx", qda_export(method = "analysis.matrix", params = list(columns = "source"), path = file.path(work, "matriz.xlsx"), format = "xlsx"))

info <- qda_project()
tm("cerrar", qda_close())
tm("abrir (con respaldo autom\u00e1tico)", qda_open(f, "Ana"))
tm("abrir de nuevo (ya respaldado hoy)", { qda_close(); qda_open(f, "Ana") })
tm("respaldo manual (qda_backup)", qda_backup())
tamano <- sum(file.size(paste0(f, c("", "-wal", "-shm"))), na.rm = TRUE)
res[nrow(res) + 1, ] <- list("tamaño del proyecto", NA, sprintf("%.1f MB (%s)", tamano / 2^20, paste(round(file.size(paste0(f, c("", "-wal"))) / 2^20, 1), collapse = " + wal ")))

# Respaldo y recuperación
txtdir <- file.path(work, "texto"); unlink(txtdir, recursive = TRUE)
tm("exportar a texto plano (git)", qda_export_text(txtdir))
res$nota[nrow(res)] <- sprintf("%.1f MB, %d archivos", sum(file.size(list.files(txtdir, recursive = TRUE, full.names = TRUE))) / 2^20,
                               length(list.files(txtdir, recursive = TRUE)))
g <- file.path(work, "restaurado.qda"); unlink(paste0(g, c("", "-wal", "-shm")))
tm("restaurar desde texto plano", qda_restore_text(txtdir, g))
seg1 <- qda_segments(); fr1 <- qda_frequencies()
qda_close(); qda_open(g, "Ana")
seg2 <- qda_segments(); fr2 <- qda_frequencies()
same <- identical(seg1[order(seg1$coding_guid), ], seg2[order(seg2$coding_guid), ]) && identical(fr1, fr2)
res[nrow(res) + 1, ] <- list("restaurado = original", NA, if (same) "sí (segmentos y frecuencias idénticos)" else "NO")
qda_close()
write.csv(res, file.path(work, "resultados.csv"), row.names = FALSE, fileEncoding = "UTF-8")
cat("\nRevisión final:", info$revision, "\n")
