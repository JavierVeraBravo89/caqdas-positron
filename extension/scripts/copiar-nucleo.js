// Mete el tarball del paquete R dentro de la extensión (r-pkg/) con un
// manifest.json, para que «Instalar el paquete R codifica» funcione sin conexión
// al repositorio. Busca ../dist/codifica_<versión>.tar.gz (lo deja
// scripts/empaquetar.sh) o la ruta de QDA_R_TARBALL. Exige que la versión del
// paquete R sea la misma de la extensión.
const fs = require('node:fs');
const path = require('node:path');

const ext = path.resolve(__dirname, '..');
const root = path.resolve(ext, '..');
const version = require(path.join(ext, 'package.json')).version;
const dst = path.join(ext, 'r-pkg');

const tarball = process.env.QDA_R_TARBALL || path.join(root, 'dist', `codifica_${version}.tar.gz`);
fs.rmSync(dst, { recursive: true, force: true });
if (!fs.existsSync(tarball)) {
  const msg = `No existe ${tarball}; el paquete saldrá sin el núcleo R. Corre scripts/empaquetar.sh desde la raíz.`;
  if (process.env.QDA_REQUIRE_CORE) { console.error(msg); process.exit(1); }
  console.warn(msg);
  process.exit(0);
}

const desc = parseDcf(fs.readFileSync(path.join(root, 'r', 'DESCRIPTION'), 'utf8'));
if (desc.Version !== version) {
  console.error(`Versiones distintas: extensión ${version}, paquete R ${desc.Version}. Usa node scripts/version.js <versión>.`);
  process.exit(1);
}
const BASE = new Set(['R', 'base', 'utils', 'tools', 'stats', 'methods', 'graphics', 'grDevices', 'grid', 'parallel', 'splines', 'stats4', 'tcltk', 'compiler']);
const imports = (desc.Imports || '').split(',').map((s) => s.trim().replace(/\s*\(.*\)$/, '')).filter((s) => s && !BASE.has(s));

fs.mkdirSync(dst, { recursive: true });
const file = path.basename(tarball);
fs.copyFileSync(tarball, path.join(dst, file));
fs.writeFileSync(path.join(dst, 'manifest.json'), JSON.stringify({ package: desc.Package, version, file, imports }, null, 2) + '\n');
console.log(`Núcleo R ${desc.Package} ${version} copiado a r-pkg/ (dependencias: ${imports.join(', ')})`);

function parseDcf(text) {
  const out = {};
  let key;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s/.test(line) && key) out[key] += ' ' + line.trim();
    else {
      const m = /^([^:]+):\s*(.*)$/.exec(line);
      if (m) { key = m[1]; out[key] = m[2]; }
    }
  }
  return out;
}
