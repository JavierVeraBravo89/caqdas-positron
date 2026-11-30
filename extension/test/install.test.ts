/**
 * Instalación del paquete R desde la extensión: comparación de versiones,
 * lectura del manifiesto y, si hay Rscript y el tarball en ../dist, una
 * instalación real en una biblioteca temporal.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { bundledCore, compareRVersions, coreStatus, installCode, installCore, runRScript } from '../src/core/install';
import { findRscript } from '../src/core/process';

test('compara versiones de R', () => {
  assert.equal(compareRVersions('0.1.0', '0.1.0'), 0);
  assert.equal(compareRVersions('0.0.0.9000', '0.1.0'), -1);
  assert.equal(compareRVersions('0.10.0', '0.9.1'), 1);
  assert.equal(compareRVersions('1.2-3', '1.2.3'), 0);
  assert.deepEqual(coreStatus(undefined, '0.1.0'), { state: 'missing' });
  assert.equal(coreStatus('0.0.0.9000', '0.1.0').state, 'outdated');
  assert.equal(coreStatus('0.1.0', '0.1.0').state, 'ok');
  assert.equal(coreStatus('0.2.0', '0.1.0').state, 'newer');
});

test('lee r-pkg/manifest.json y arma el código de instalación', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qda-ext-'));
  assert.equal(bundledCore(dir), undefined);
  fs.mkdirSync(path.join(dir, 'r-pkg'));
  fs.writeFileSync(path.join(dir, 'r-pkg', 'manifest.json'), JSON.stringify({ version: '0.1.0', file: 'codifica_0.1.0.tar.gz', imports: ['DBI', 'jsonlite'] }));
  assert.equal(bundledCore(dir), undefined, 'sin tarball no hay núcleo');
  fs.writeFileSync(path.join(dir, 'r-pkg', 'codifica_0.1.0.tar.gz'), '');
  const core = bundledCore(dir)!;
  assert.equal(core.version, '0.1.0');
  assert.deepEqual(core.imports, ['DBI', 'jsonlite']);
  const code = installCode({ ...core, tarball: "C:\\Users\\O'Neil\\codifica_0.1.0.tar.gz" });
  assert.match(code, /deps <- c\('DBI', 'jsonlite'\)/);
  assert.match(code, /install\.packages\('C:\/Users\/O\\'Neil\/codifica_0\.1\.0\.tar\.gz', lib = lib, repos = NULL, type = "source"\)/);
});

const rs = findRscript(process.env.QDA_RSCRIPT);
const version = require('../../package.json').version;
const tarball = path.resolve(__dirname, '..', '..', '..', 'dist', `codifica_${version}.tar.gz`);
// Con QDA_TEST_INSTALL_DEPS=1 la prueba corre aunque falten dependencias, y las baja de CRAN (así se prueba un R recién instalado).
const canInstall = !!rs && fs.existsSync(tarball) && (!!process.env.QDA_TEST_INSTALL_DEPS || spawnSync(rs, ['-e', 'quit(status = !all(vapply(c("DBI","RSQLite","jsonlite","httpuv","openssl","blob","uuid"), requireNamespace, logical(1), quietly = TRUE)))']).status === 0);

test('instala el tarball en una biblioteca nueva', { skip: !canInstall && `sin Rscript, dependencias o ${tarball}` }, async () => {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'qda-lib-'));
  const prev = process.env.R_LIBS_USER;
  process.env.R_LIBS_USER = lib;
  try {
    const outp = await installCore(rs!, { tarball, version, imports: ['DBI', 'RSQLite', 'jsonlite', 'httpuv', 'openssl', 'blob', 'uuid'] });
    assert.match(outp, new RegExp(`QDA_INSTALLED=${version.replace(/\./g, '\\.')}`));
    assert.ok(fs.existsSync(path.join(lib, 'codifica', 'DESCRIPTION')));
    const v = await runRScript(rs!, `.libPaths(c(${JSON.stringify(lib)}, .libPaths())); cat(as.character(packageVersion("codifica")))`, 60_000);
    assert.equal(v.trim(), version);
  } finally {
    if (prev === undefined) delete process.env.R_LIBS_USER; else process.env.R_LIBS_USER = prev;
    fs.rmSync(lib, { recursive: true, force: true });
  }
});
