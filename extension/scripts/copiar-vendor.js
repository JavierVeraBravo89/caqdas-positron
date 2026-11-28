// Copia a media/vendor/ las bibliotecas de gráficos que usan los paneles, para
// que la extensión funcione sin conexión. Se ejecuta en cada build.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const dst = path.join(root, 'media', 'vendor');
const files = [
  ['cytoscape/dist/cytoscape.min.js', 'cytoscape.min.js', 'cytoscape/LICENSE'],
  ['vega/build/vega.min.js', 'vega.min.js', 'vega/LICENSE'],
  ['vega-lite/build/vega-lite.min.js', 'vega-lite.min.js', 'vega-lite/LICENSE'],
  ['vega-embed/build/vega-embed.min.js', 'vega-embed.min.js', 'vega-embed/LICENSE'],
];
fs.mkdirSync(dst, { recursive: true });
const notices = ['Bibliotecas incluidas en la extensión, con sus licencias.\n'];
for (const [from, to, lic] of files) {
  const src = path.join(root, 'node_modules', from);
  if (!fs.existsSync(src)) { console.error(`Falta ${src}; ejecuta npm ci.`); process.exit(1); }
  fs.copyFileSync(src, path.join(dst, to));
  const pkg = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', from.split('/')[0], 'package.json'), 'utf8'));
  const licPath = path.join(root, 'node_modules', lic);
  notices.push(`\n=== ${pkg.name} ${pkg.version} (${pkg.license}) ===\n\n${fs.existsSync(licPath) ? fs.readFileSync(licPath, 'utf8') : ''}`);
}
fs.writeFileSync(path.join(dst, 'LICENCIAS.txt'), notices.join(''));
