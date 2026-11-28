// Copia ../referencia dentro de la extensión antes de empaquetar, para que el
// servidor simulado tenga el proyecto de referencia también fuera del repositorio.
const fs = require('node:fs');
const path = require('node:path');
const src = path.resolve(__dirname, '..', '..', 'referencia');
const dst = path.resolve(__dirname, '..', 'referencia');
if (!fs.existsSync(src)) {
  console.warn(`No existe ${src}; el paquete saldrá sin proyecto de referencia.`);
  process.exit(0);
}
fs.rmSync(dst, { recursive: true, force: true });
fs.cpSync(src, dst, { recursive: true });
console.log(`Copiado ${src} -> ${dst}`);
