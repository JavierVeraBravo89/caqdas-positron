# Contrato núcleo R ↔ extensión

`qda-rpc.openrpc.json` es el contrato 0.1 (OpenRPC 1.2.6): JSON-RPC 2.0 sobre HTTP local, `POST /rpc`, cabecera `Authorization: Bearer <QDA_TOKEN>`, 20 métodos, posiciones en puntos de código Unicode con inicio 0 y final exclusivo.

Los dos lados se construyen contra este archivo. Cualquier cambio se coordina entre el hilo del núcleo (`r/`) y el de la extensión (`extension/`) antes de editarlo, y sube la versión según la regla de `info.description`.

Respuestas grabadas (ítem N14 del backlog): `contract/recorded/<método>.json`, una por método, con la petición y la respuesta JSON-RPC completas, y ejemplos de error en `contract/recorded/errores/`. Las genera `codifica::qda_record_responses()` desde el proyecto de `referencia/`, con GUID y fechas deterministas.
