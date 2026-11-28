#!/bin/sh
# Uso: prueba-002-003.sh <repo>   Aplica 001+002+003 sobre datos mínimos y prueba las restricciones.
set -u
R=$1; D=$(mktemp -d); DB=$D/t.db; U=00000000-0000-4000-8000-000000000002
g(){ printf '00000000-0000-4000-8000-%012d' $1; }
SEED=$(dirname "$0")/datos-minimos.sql
( echo "PRAGMA foreign_keys=ON;"; cat $R/r/inst/migraciones/001-esquema-inicial.sql $SEED; echo "PRAGMA foreign_keys=OFF;"
  for f in 002-multimedia 003-mapas; do sed 's/^COMMIT;$/SELECT count(*) AS fk_violaciones FROM pragma_foreign_key_check;\nCOMMIT;/' $R/contract/0.2/migraciones/$f.sql; done ) | sqlite3 -bail $DB >/dev/null || { echo "FALLA migración"; exit 1; }
pass=0; fail=0
ok(){ out=$(echo "PRAGMA foreign_keys=ON; $2" | sqlite3 -bail $DB 2>&1); if [ $? -eq 0 ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "FALLA (debía aceptar) $1: $out"; fi; }
no(){ out=$(echo "PRAGMA foreign_keys=ON; $2" | sqlite3 -bail $DB 2>&1); if [ $? -ne 0 ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "FALLA (debía rechazar) $1"; fi; }
SEL="INSERT INTO selection (guid,source_guid,kind,start_pos,end_pos,x,y,w,h,start_ms,end_ms,created_by,created_at,modified_by,modified_at) VALUES"
[ "$(sqlite3 $DB 'PRAGMA user_version')" = 3 ] && pass=$((pass+1)) || { fail=$((fail+1)); echo "FALLA user_version"; }
[ "$(sqlite3 $DB "SELECT kind||start_pos||end_pos FROM selection")" = text04 ] && pass=$((pass+1)) || { fail=$((fail+1)); echo "FALLA copia de selection"; }
[ "$(sqlite3 $DB "SELECT sql LIKE '%REFERENCES selection(guid)%' FROM sqlite_master WHERE name='coding'")" = 1 ] && pass=$((pass+1)) || { fail=$((fail+1)); echo "FALLA referencia de coding"; }
no "texto fuera de rango" "$SEL ('$(g 40)','$(g 3)','text',0,99,NULL,NULL,NULL,NULL,NULL,NULL,'$U','t','$U','t');"
ok "texto válido" "$SEL ('$(g 41)','$(g 3)','text',5,10,NULL,NULL,NULL,NULL,NULL,NULL,'$U','t','$U','t');"
no "región en fuente de texto" "$SEL ('$(g 42)','$(g 3)','region',NULL,NULL,0,0,5,5,NULL,NULL,'$U','t','$U','t');"
ok "imagen con región" "INSERT INTO source (guid,name,plain_text,sha256,n_codepoints,created_by,created_at,modified_by,modified_at,kind,original_format) VALUES ('$(g 50)','F','',printf('%064d',0),0,'$U','t','$U','t','image','png'); INSERT INTO source_media VALUES ('$(g 50)','image/png','f.png',printf('%064d',0),10,100,80,NULL); $SEL ('$(g 43)','$(g 50)','region',NULL,NULL,10,10,50,50,NULL,NULL,'$U','t','$U','t');"
no "región fuera de la imagen" "$SEL ('$(g 44)','$(g 50)','region',NULL,NULL,60,10,50,50,NULL,NULL,'$U','t','$U','t');"
no "región de ancho 0" "$SEL ('$(g 45)','$(g 50)','region',NULL,NULL,1,1,0,5,NULL,NULL,'$U','t','$U','t');"
no "región con posiciones de texto" "$SEL ('$(g 46)','$(g 50)','region',0,1,1,1,5,5,NULL,NULL,'$U','t','$U','t');"
ok "video con intervalo" "INSERT INTO source (guid,name,plain_text,sha256,n_codepoints,created_by,created_at,modified_by,modified_at,kind) VALUES ('$(g 51)','V','hola',printf('%064d',0),4,'$U','t','$U','t','video'); $SEL ('$(g 47)','$(g 51)','time',NULL,NULL,NULL,NULL,NULL,NULL,1000,5000,'$U','t','$U','t'); INSERT INTO sync_point VALUES ('$(g 51)',0,0),('$(g 51)',2,1500);"
no "intervalo invertido" "$SEL ('$(g 48)','$(g 51)','time',NULL,NULL,NULL,NULL,NULL,NULL,5000,1000,'$U','t','$U','t');"
no "intervalo en imagen" "$SEL ('$(g 49)','$(g 50)','time',NULL,NULL,NULL,NULL,NULL,NULL,0,10,'$U','t','$U','t');"
no "ruta con .." "UPDATE source_media SET rel_path='../x';"
no "ruta absoluta" "UPDATE source_media SET rel_path='/etc/x';"
no "kind desconocido" "UPDATE source SET kind='pdf' WHERE guid='$(g 3)';"
no "relación consigo mismo" "INSERT INTO code_relation (guid,from_code,to_code,type,created_by,created_at,modified_by,modified_at) VALUES ('$(g 60)','$(g 8)','$(g 8)','causa','$U','t','$U','t');"
ok "relación y mapa" "INSERT INTO code_relation (guid,from_code,to_code,type,created_by,created_at,modified_by,modified_at) VALUES ('$(g 61)','$(g 8)','$(g 9)','causa','$U','t','$U','t'); INSERT INTO graph VALUES ('$(g 70)','M',NULL,'$U','t','$U','t',NULL),('$(g 71)','M2',NULL,'$U','t','$U','t',NULL); INSERT INTO graph_vertex (guid,graph_guid,target_type,target_guid,label) VALUES ('$(g 72)','$(g 70)','code','$(g 8)','A'),('$(g 73)','$(g 70)','free',NULL,'idea'),('$(g 74)','$(g 71)','free',NULL,'otra'); INSERT INTO graph_edge (guid,graph_guid,from_vertex,to_vertex,relation_guid) VALUES ('$(g 75)','$(g 70)','$(g 72)','$(g 73)','$(g 61)'); INSERT INTO note_link VALUES ('$(g 30)','graph','$(g 70)');"
no "relación duplicada" "INSERT INTO code_relation (guid,from_code,to_code,type,created_by,created_at,modified_by,modified_at) VALUES ('$(g 62)','$(g 8)','$(g 9)','causa','$U','t','$U','t');"
no "arista entre mapas" "INSERT INTO graph_edge (guid,graph_guid,from_vertex,to_vertex) VALUES ('$(g 76)','$(g 70)','$(g 72)','$(g 74)');"
no "vértice libre con destino" "INSERT INTO graph_vertex (guid,graph_guid,target_type,target_guid) VALUES ('$(g 77)','$(g 70)','free','$(g 8)');"
no "vértice de código sin destino" "INSERT INTO graph_vertex (guid,graph_guid,target_type,target_guid) VALUES ('$(g 78)','$(g 70)','code',NULL);"
no "consulta con JSON inválido" "INSERT INTO saved_query (guid,name,expr,created_by,created_at,modified_by,modified_at) VALUES ('$(g 80)','q','{x','$U','t','$U','t');"
ok "consulta válida" "INSERT INTO saved_query (guid,name,expr,created_by,created_at,modified_by,modified_at) VALUES ('$(g 81)','q','{\"op\":\"code\"}','$U','t','$U','t');"
no "note_link con destino desconocido" "INSERT INTO note_link VALUES ('$(g 30)','mapa','$(g 70)');"
no "codificación huérfana" "INSERT INTO coding (guid,selection_guid,code_guid,created_by,created_at) VALUES ('$(g 90)','$(g 99)','$(g 8)','$U','t');"
no "borrar tramo codificado" "DELETE FROM selection WHERE guid='$(g 20)';"
no "texto de fuente inmutable" "UPDATE source SET plain_text='x' WHERE guid='$(g 3)';"
[ -z "$(sqlite3 $DB 'PRAGMA foreign_key_check')" ] && [ "$(sqlite3 $DB 'PRAGMA integrity_check')" = ok ] && pass=$((pass+1)) || { fail=$((fail+1)); echo "FALLA integridad"; }
echo "pruebas: $pass correctas, $fail fallidas"; rm -rf $D; [ $fail -eq 0 ]
