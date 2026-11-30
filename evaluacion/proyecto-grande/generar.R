# Genera un corpus sintético de entrevistas para probar Codifica con un
# proyecto de tamaño real. Uso:
#   Rscript generar.R <carpeta> [n_entrevistas=50] [palabras=9000] [semilla=2026]
# Escribe E001.txt ... y casos.csv (caso, edad, sexo, comuna, grupo).
args <- commandArgs(trailingOnly = TRUE)
dir <- args[1]
n <- if (length(args) >= 2) as.integer(args[2]) else 50L
palabras <- if (length(args) >= 3) as.integer(args[3]) else 9000L
set.seed(if (length(args) >= 4) as.integer(args[4]) else 2026L)
dir.create(dir, showWarnings = FALSE, recursive = TRUE)

temas <- list(
  acceso = c("consultorio", "hora", "espera", "derivación", "especialista", "urgencia", "lista de espera", "Fonasa"),
  familia = c("mi hija", "mi marido", "la abuela", "los niños", "mi papá", "la familia", "mi señora", "el sobrino"),
  trabajo = c("el turno", "la pega", "el jefe", "el sueldo", "la feria", "el contrato", "las horas extra", "la micro"),
  tratamiento = c("las pastillas", "la insulina", "el control", "los exámenes", "la dieta", "el remedio", "la receta", "la enfermera"),
  emociones = c("la pena", "la rabia", "el miedo", "la vergüenza", "la esperanza", "el cansancio", "la angustia", "la alegría"),
  barrio = c("la junta de vecinos", "la plaza", "la villa", "el almacén", "la parroquia", "la cancha", "el pasaje", "la sede"),
  dinero = c("las cuentas", "la deuda", "el bono", "la pensión", "el arriendo", "la tarjeta", "la plata", "el copago"),
  informacion = c("internet", "la tele", "el médico", "un folleto", "la vecina", "WhatsApp", "la radio", "el farmacéutico"),
  tiempo = c("la mañana", "el invierno", "los domingos", "la noche", "el verano", "las vacaciones", "fin de mes", "la pandemia"),
  cuerpo = c("la espalda", "las piernas", "la vista", "el azúcar", "la presión", "el sueño", "el peso", "los pies")
)
verbos <- c("me cuesta", "me ayuda", "me preocupa", "no entiendo", "siempre pienso en", "nunca tengo tiempo para",
            "me acuerdo de", "le tengo miedo a", "estoy pendiente de", "dependo de", "converso con", "evito")
conectores <- c("Y bueno,", "Entonces", "La verdad es que", "O sea,", "Igual", "Pero", "Al final", "Como le decía,",
                "No sé,", "Fíjese que", "Mire,", "A veces")
cierres <- c(".", ".", ".", ", ¿me entiende?", "... no sé.", ", eso.", " \U0001F642.", ", cachai.")
preguntas <- c("¿Cómo ha sido su experiencia con %s?", "¿Qué significa para usted %s?",
               "¿Me puede contar más sobre %s?", "¿Quién le ayuda con %s?", "¿Cuándo empezó a pensar en %s?")

frase <- function(foco) {
  t1 <- sample(temas[[foco]], 1); t2 <- sample(unlist(temas), 1)
  paste0(sample(conectores, 1), " ", sample(verbos, 1), " ", t1, " y ", sample(c("también", "de repente", "harto", "poco"), 1),
         " ", t2, sample(cierres, 1))
}

casos <- data.frame(caso = sprintf("E%03d", seq_len(n)),
                    edad = sample(22:84, n, TRUE),
                    sexo = sample(c("Mujer", "Hombre", "Otro"), n, TRUE, prob = c(.55, .42, .03)),
                    comuna = sample(c("Puente Alto", "La Pintana", "Valparaíso", "Temuco", "Antofagasta", "Ñuñoa"), n, TRUE),
                    grupo = sample(c("A", "B"), n, TRUE), stringsAsFactors = FALSE)
for (i in seq_len(n)) {
  out <- character(); w <- 0L
  while (w < palabras) {
    foco <- sample(names(temas), 1)
    q <- sprintf(sample(preguntas, 1), sample(temas[[foco]], 1))
    resp <- paste(vapply(seq_len(sample(4:12, 1)), function(k) frase(if (runif(1) < .75) foco else sample(names(temas), 1)), ""),
                  collapse = " ")
    out <- c(out, paste("Entrevistadora:", q), "", paste("Participante:", resp), "")
    w <- w + lengths(strsplit(q, " ")) + lengths(strsplit(resp, " ")) + 2L
  }
  con <- file(file.path(dir, paste0(casos$caso[i], ".txt")), "wb")
  writeBin(charToRaw(enc2utf8(paste(out, collapse = "\n"))), con); close(con)
}
write.csv(casos, file.path(dir, "casos.csv"), row.names = FALSE, fileEncoding = "UTF-8")
cat(sprintf("%d entrevistas en %s\n", n, dir))
