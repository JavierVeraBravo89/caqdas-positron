/**
 * Multimedia (etapa B) en el simulador: importar imagen y audio con su VTT,
 * codificar regiones e intervalos, sincronizar, y la misma forma y los mismos
 * números que las respuestas grabadas por el núcleo R.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import Ajv from 'ajv';
import { QdaClient, QdaError } from '../src/rpc/client';
import { ERROR_CODES, MethodName, Methods, STAGE_B_MEDIA_METHODS } from '../src/rpc/types';
import { loadReference } from '../src/mock/reference';
import { MockServer, startMockServer } from '../src/mock/server';
import { MockProject } from '../src/mock/store';
import { imageSize, timedTranscript, timeToText, wavDuration } from '../src/mock/stageB-medios';
import { loadContract02, referenceDir, repoRoot } from './helpers';

const contract = loadContract02();
const ajv = new Ajv({ strict: false, allErrors: true });
const compile = (schema: object) => ajv.compile({ ...schema, components: contract.components });
const validators = new Map<string, ReturnType<typeof compile>>(contract.methods.map((m: any) => [m.name, compile(m.result.schema)]));
const covered = new Set<string>();
const recordedDir = path.join(repoRoot(), 'contract', 'recorded');
const recorded = (f: string) => JSON.parse(fs.readFileSync(path.join(recordedDir, `${f}.json`), 'utf8')).response.result;

let srv: MockServer;
let c: QdaClient;
const call = async <M extends MethodName>(m: M, p: Methods[M]['params']) => {
  const r = await c.call(m, p);
  const v = validators.get(m)!;
  assert.ok(v(r), `${m}: ${ajv.errorsText(v.errors)}\n${JSON.stringify(r).slice(0, 500)}`);
  covered.add(m);
  return r;
};
async function expectError(code: keyof typeof ERROR_CODES, fn: () => Promise<unknown>) {
  try { await fn(); } catch (e) {
    assert.ok(e instanceof QdaError, String(e));
    assert.equal(e.code, code, e.message);
    return e;
  }
  assert.fail(`se esperaba ${code}`);
}

const medios = path.join(referenceDir(), 'medios');
const img = path.join(medios, 'M01-sala-de-espera.png');
const wav = path.join(medios, 'M02-entrevista.wav');
const vtt = path.join(medios, 'M02-entrevista.vtt');

describe('multimedia en el simulador', () => {
  const ref = referenceDir();
  before(async () => {
    const project = new MockProject();
    project.registerOpenable(ref, (p) => loadReference(p, ref));
    srv = await startMockServer({ project, contract });
    c = new QdaClient({ baseUrl: srv.url, token: srv.token });
    await c.call('project.open', { path: ref, user: 'Prueba' });
  });
  after(() => srv.close());

  test('cabeceras: tamaño de la imagen y duración del WAV', () => {
    assert.deepEqual(imageSize(fs.readFileSync(img)), [240, 160]);
    assert.equal(wavDuration(fs.readFileSync(wav)), 12000);
  });

  test('transcripción VTT: un párrafo por intervención y un punto por inicio, igual que el núcleo', () => {
    const t = timedTranscript(fs.readFileSync(vtt, 'utf8'));
    assert.match(t.text, /^Entrevistadora: ¿Cómo se acuerda/);
    assert.deepEqual(t.points, [{ position: 0, ms: 0 }, { position: 56, ms: 3500 }, { position: 132, ms: 8000 }, { position: 190, ms: 12000 }]);
    assert.deepEqual(timeToText(t.points, 190, 3500, 8000), [56, 132]);
    if (fs.existsSync(recordedDir)) assert.deepEqual(t.points, recorded('sync.list').points);
  });

  test('importa la imagen y el audio con su VTT, y los métodos validan contra el contrato', async () => {
    const r = await call('source.import', { paths: [img, wav, vtt] });
    assert.equal(r.report.imported.length, 2);
    assert.deepEqual(r.report.imported.map((s) => s.kind), ['image', 'audio']);
    assert.match(r.report.warnings![0].message, /M02-entrevista\.vtt/);
    const [im, au] = r.report.imported.map((s) => s.guid);
    const mi = await call('source.media', { guid: im });
    assert.equal(mi.media.width, 240);
    const ma = await call('source.media', { guid: au });
    assert.equal(ma.media.duration_ms, 12000);
    if (fs.existsSync(recordedDir)) {
      const rec = recorded('source.media.audio').media;
      assert.deepEqual(Object.keys(ma.media).sort(), Object.keys(rec).sort());
      assert.equal(ma.media.sha256, rec.sha256);
    }
    const codes = (await c.call('code.list', {})).codes;
    const code = codes[0].guid;
    const reg = await call('coding.addRegion', { source_guid: im, code_guid: code, region: { x: 130, y: 30, w: 100, h: 120 } });
    assert.equal(reg.selection.kind, 'region');
    assert.deepEqual([reg.selection.start, reg.selection.end], [0, 0]);
    const tim = await call('coding.addRegion', { source_guid: au, code_guid: code, time: { start_ms: 3500, end_ms: 8000 } });
    assert.deepEqual(tim.selection.time, { start_ms: 3500, end_ms: 8000 });
    await expectError('E_CONFLICT', () => c.call('coding.addRegion', { source_guid: au, code_guid: code, time: { start_ms: 3500, end_ms: 8000 } }));
    await expectError('E_INVALID_RANGE', () => c.call('coding.addRegion', { source_guid: im, code_guid: code, region: { x: 200, y: 0, w: 100, h: 10 } }));
    await expectError('E_INVALID_RANGE', () => c.call('coding.addRegion', { source_guid: au, code_guid: code, time: { start_ms: 0, end_ms: 20000 } }));
    await expectError('E_VALIDATION', () => c.call('coding.addRegion', { source_guid: im, code_guid: code, time: { start_ms: 0, end_ms: 5 } }));
    await expectError('E_VALIDATION', () => c.call('selection.update', { guid: reg.selection.guid, start: 0, end: 3 }));
    const segs = await call('segments.query', { source_guids: [im, au] });
    const t = segs.segments.find((s) => s.kind === 'time')!;
    assert.match(t.text, /^\[0:03 – 0:08\] Participante: La dejo al lado/);
    assert.equal(segs.segments.find((s) => s.kind === 'region')!.text, '[región 100 × 120 en (130, 30)]');
    if (fs.existsSync(recordedDir)) {
      const rec = recorded('segments.query.medios').segments;
      assert.equal(rec.find((s: any) => s.kind === 'region').text, '[región 100 × 120 en (130, 30)]');
    }
    const sl = await call('sync.list', { source_guid: au });
    assert.equal(sl.points.length, 4);
    const ss = await call('sync.save', { source_guid: au, points: [{ position: 0, ms: 0 }, { position: 56, ms: 3400 }] });
    assert.equal(ss.n, 2);
    await expectError('E_VALIDATION', () => c.call('sync.save', { source_guid: au, points: [{ position: 0, ms: 10 }, { position: 5, ms: 0 }] }));
    await expectError('E_INVALID_RANGE', () => c.call('sync.save', { source_guid: au, points: [{ position: 9999, ms: 0 }] }));
    const src = await call('source.get', { guid: au });
    assert.equal(src.source.kind, 'audio');
    assert.ok(src.source.text.startsWith('Entrevistadora'));
    // Repetir la importación omite los archivos.
    const again = await call('source.import', { paths: [img] });
    assert.match(again.report.skipped[0].reason, /ya importada/);
    for (const m of STAGE_B_MEDIA_METHODS) assert.ok(covered.has(m), m);
  });

  test('un VTT con el mismo nombre al lado del audio se usa sin pedirlo', async () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'qda-medios-'));
    fs.writeFileSync(path.join(d, 'otra.wav'), Buffer.concat([fs.readFileSync(wav), Buffer.from([0])]));
    fs.copyFileSync(vtt, path.join(d, 'otra.vtt'));
    const r = await call('source.import', { paths: [path.join(d, 'otra.wav')] });
    assert.match(r.report.warnings![0].message, /misma carpeta/);
    assert.equal((await c.call('sync.list', { source_guid: r.report.imported[0].guid })).points.length, 4);
  });
});
