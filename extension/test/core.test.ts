/**
 * De punta a punta con el núcleo R real: crea el proyecto de ejemplo, lanza
 * qda_serve(), codifica un emoji y comprueba qda_sync(). Se omite si no hay
 * Rscript con el paquete codifica instalado.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { findRscript, rString, runR, startCore } from '../src/core/process';
import { PositionMap } from '../src/positions';
import { QdaClient } from '../src/rpc/client';

const rs = findRscript(process.env.QDA_RSCRIPT);
const hasCaqdas = !!rs && spawnSync(rs, ['-e', 'quit(status = !requireNamespace("codifica", quietly = TRUE))']).status === 0;

test('núcleo R real: abrir, codificar y sincronizar', { skip: !hasCaqdas && 'sin Rscript con codifica' }, async () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'qda-')), 'ref.qda').replace(/\\/g, '/');
  await runR(rs!, `invisible(codifica::qda_example(${rString(file)}, user = "Prueba"))`);
  const core = await startCore(rs!);
  try {
    const c = new QdaClient({ baseUrl: core.url, token: core.token });
    await c.call('project.open', { path: file, user: 'Prueba' });
    const { sources } = await c.call('source.list', {});
    assert.equal(sources.length, 5);
    const x01 = sources.find((s) => s.name.startsWith('X01'))!;
    const src = (await c.call('source.get', { guid: x01.guid })).source;
    const m = new PositionMap(src.text);
    const u = src.text.indexOf('😀');
    const code = (await c.call('code.list', {})).codes[0].children![0];
    await c.call('coding.add', { source_guid: x01.guid, start: m.toCodepoint(u), end: m.toCodepoint(u + 2, 'end'), code_guid: code.guid });
    const seg = (await c.call('segments.query', { code_guids: [code.guid], source_guids: [x01.guid] })).segments;
    assert.deepEqual(seg.map((s) => s.text), ['😀']);
    const n = await runR(rs!, `codifica::qda_sync(${rString(file)}); cat(nrow(segmentos))`);
    assert.equal(n.trim(), '27');
  } finally {
    core.stop();
  }
});

test('Rscript inexistente da un error claro', async () => {
  await assert.rejects(startCore('/no/existe/Rscript'), /No se pudo ejecutar/);
});
