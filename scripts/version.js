#!/usr/bin/env node
// Una sola versión para la extensión y el paquete R.
//
//   node scripts/version.js           muestra la versión de cada parte
//   node scripts/version.js --check   falla si no coinciden (lo usa la CI)
//   node scripts/version.js 0.2.0     fija esa versión en extension/package.json,
//                                     extension/package-lock.json, r/DESCRIPTION
//                                     y CITATION.cff
//
// La versión es X.Y.Z, válida a la vez para npm/vsce y para R.
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const pkgPath = path.join(root, 'extension', 'package.json');
const lockPath = path.join(root, 'extension', 'package-lock.json');
const descPath = path.join(root, 'r', 'DESCRIPTION');
const cffPath = path.join(root, 'CITATION.cff');

const read = () => ({
  extension: JSON.parse(fs.readFileSync(pkgPath, 'utf8')).version,
  r: /^Version:\s*(\S+)/m.exec(fs.readFileSync(descPath, 'utf8'))[1],
  cff: fs.existsSync(cffPath) ? /^version:\s*(\S+)/m.exec(fs.readFileSync(cffPath, 'utf8'))?.[1] : undefined,
});

const arg = process.argv[2];
const v = read();
if (!arg) {
  console.log(`extensión ${v.extension}\npaquete R ${v.r}`);
} else if (arg === '--check') {
  if (v.extension !== v.r) {
    console.error(`Versiones distintas: extensión ${v.extension}, paquete R ${v.r}. Corre node scripts/version.js <versión>.`);
    process.exit(1);
  }
  if (v.cff !== undefined && v.cff !== v.r) {
    console.error(`CITATION.cff dice ${v.cff} y el paquete R ${v.r}. Corre node scripts/version.js <versión>.`);
    process.exit(1);
  }
  const tag = process.env.GITHUB_REF_TYPE === 'tag' ? process.env.GITHUB_REF_NAME : undefined;
  if (tag && tag !== `v${v.r}`) {
    console.error(`La etiqueta ${tag} no coincide con la versión ${v.r}.`);
    process.exit(1);
  }
  console.log(`Versión ${v.r} en ambas partes.`);
} else {
  if (!/^\d+\.\d+\.\d+$/.test(arg)) {
    console.error('La versión debe ser X.Y.Z (por ejemplo 0.2.0).');
    process.exit(1);
  }
  const replaceVersion = (file) => {
    const text = fs.readFileSync(file, 'utf8');
    const j = JSON.parse(text);
    j.version = arg;
    if (j.packages && j.packages['']) j.packages[''].version = arg;
    fs.writeFileSync(file, JSON.stringify(j, null, 2) + '\n');
  };
  replaceVersion(pkgPath);
  if (fs.existsSync(lockPath)) replaceVersion(lockPath);
  fs.writeFileSync(descPath, fs.readFileSync(descPath, 'utf8').replace(/^Version:.*$/m, `Version: ${arg}`));
  if (fs.existsSync(cffPath)) {
    fs.writeFileSync(cffPath, fs.readFileSync(cffPath, 'utf8').replace(/^version:.*$/m, `version: ${arg}`));
  }
  console.log(`Versión ${arg} fijada en la extensión y el paquete R. Agrega una entrada en CAMBIOS.md.`);
}
