/**
 * El servidor simulado contra el contrato: cada respuesta de los 20 métodos
 * de 0.1 valida contra el esquema de resultado del contrato 0.2 (que los
 * incluye sin cambios de significado), y cada error contra ErrorData con el
 * código numérico correcto. Los métodos de la etapa A están en
 * test/stageA.test.ts.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import Ajv from 'ajv';
import { QdaClient, QdaError } from '../src/rpc/client';
import { ALL_METHODS, ERROR_CODES, METHOD_NAMES, MethodName, Methods, WRITE_METHODS } from '../src/rpc/types';
import { loadReference } from '../src/mock/reference';
import { MockServer, startMockServer } from '../src/mock/server';
import { MockProject } from '../src/mock/store';
import { loadContract, loadContract02, referenceDir } from './helpers';

const active = loadContract();
const contract = loadContract02();
const ajv = new Ajv({ strict: false, allErrors: true });
// Las referencias del contrato son '#/components/schemas/X': se compila cada
// esquema dentro de un documento que lleva los componentes.
const validator = (schema: object) => ajv.compile({ ...schema, components: contract.components });
const resultValidators = new Map<string, ReturnType<typeof validator>>(
  contract.methods.map((m: any) => [m.name, validator(m.result.schema)]),
);
const errorDataValidator = validator({ $ref: '#/components/schemas/ErrorData' });
const covered = new Set<string>();

function checkResult(method: string, result: unknown) {
  const v = resultValidators.get(method)!;
  assert.ok(v(result), `${method}: ${ajv.errorsText(v.errors)}\n${JSON.stringify(result).slice(0, 400)}`);
  covered.add(method);
}

let srv: MockServer;
let c: QdaClient;
const call = async <M extends MethodName>(m: M, p: Methods[M]['params']) => {
  const r = await c.call(m, p);
  checkResult(m, r);
  return r;
};
async function expectError(code: keyof typeof ERROR_CODES, fn: () => Promise<unknown>) {
  try { await fn(); } catch (e) {
    assert.ok(e instanceof QdaError, String(e));
    assert.equal(e.code, code, e.message);
    assert.equal(e.rpcCode, ERROR_CODES[code]);
    assert.ok(errorDataValidator({ code: e.code, message: e.message, ...(e.details ? { details: e.details } : {}) }));
    return;
  }
  assert.fail(`se esperaba ${code}`);
}

describe('contrato', () => {
  test('la lista de métodos y de escrituras coincide con el archivo (0.1, etapa A y lo que la extensión ya usa de la B)', () => {
    const mine = active.methods.filter((m: any) => m['x-stage'] === '0.1' || m['x-stage'] === 'A' || ((m['x-stage'] === 'B' || m['x-stage'] === '0.3') && ALL_METHODS.includes(m.name)));
    assert.deepEqual(mine.filter((m: any) => m['x-stage'] === '0.1').map((m: any) => m.name).sort(), [...METHOD_NAMES].sort());
    assert.deepEqual(mine.map((m: any) => m.name).sort(), [...ALL_METHODS].sort());
    const writes = mine.filter((m: any) => m['x-writes']).map((m: any) => m.name).sort();
    assert.deepEqual(writes, [...WRITE_METHODS].sort());
    for (const [k, v] of Object.entries(contract.components.errors) as [string, any][]) {
      assert.equal((ERROR_CODES as any)[k], v.code, k);
    }
    assert.equal(contract.info.version, '0.2.0');
    assert.ok(['0.1.0', '0.2.0', '0.3.0'].includes(active.info.version), active.info.version);
  });
});

describe('servidor simulado', () => {
  const ref = referenceDir();
  before(async () => {
    const project = new MockProject();
    project.registerOpenable(ref, (p) => loadReference(p, ref, { cases: false }));
    srv = await startMockServer({ project, contract });
    c = new QdaClient({ baseUrl: srv.url, token: srv.token });
  });
  after(() => srv.close());

  test('rechaza una clave equivocada', async () => {
    const bad = new QdaClient({ baseUrl: srv.url, token: 'otra' });
    await assert.rejects(bad.call('source.list', {}), (e: QdaError) => e.code === 'E_TRANSPORT');
  });

  test('rpc.discover devuelve el contrato y las notificaciones responden 202', async () => {
    const post = (body: object) => fetch(`${srv.url}/rpc`, { method: 'POST', headers: { Authorization: `Bearer ${srv.token}` }, body: JSON.stringify(body) });
    const d = await (await post({ jsonrpc: '2.0', id: 1, method: 'rpc.discover' })).json() as any;
    assert.equal(d.result.info.version, '0.2.0');
    const n = await post({ jsonrpc: '2.0', method: 'source.list', params: {} });
    assert.equal(n.status, 202);
    assert.equal(await n.text(), '');
  });

  test('antes de abrir un proyecto responde E_NO_PROJECT', async () => {
    await expectError('E_NO_PROJECT', () => c.call('source.list', {}));
  });

  test('recorrido por los 20 métodos sobre el proyecto de referencia', async () => {
    const open = await call('project.open', { path: ref, user: 'Prueba' });
    assert.equal(open.project.user.name, 'Prueba');
    const rev0 = open.revision;

    const { sources } = await call('source.list', {});
    assert.equal(sources.length, 5);
    assert.equal(sources.reduce((n, s) => n + s.n_codings, 0), 26);

    const x01 = sources.find((s) => s.name === 'X01-caracteres.txt')!;
    const src = (await call('source.get', { guid: x01.guid })).source;
    assert.equal(src.n_codepoints, x01.n_codepoints);
    const expectedSha = fs.readFileSync(path.join(ref, 'fuentes.csv'), 'utf8').split('\n').find((l) => l.startsWith('X01'))!.split(',')[4].trim();
    assert.equal(src.sha256, expectedSha);

    const tree = (await call('code.list', {})).codes;
    const flat = (cs: typeof tree): typeof tree => cs.flatMap((x) => [x, ...flat(x.children ?? [])]);
    assert.equal(flat(tree).length, 13);

    const nuevo = (await call('code.create', { name: 'Prueba', color: '#123456' })).code;
    assert.equal(nuevo.parent_guid, null);
    await expectError('E_CONFLICT', () => c.call('code.create', { name: 'Prueba' }));
    // Idempotencia con GUID propuesto.
    const g = '0b1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e6';
    const a1 = await call('code.create', { name: 'Idem', guid: g });
    const a2 = await call('code.create', { name: 'Idem', guid: g });
    assert.equal(a1.revision, a2.revision);

    await call('code.update', { guid: nuevo.guid, fields: { name: 'Prueba 2', status: 'candidate' } });
    const padre = tree[0];
    await call('code.move', { guid: nuevo.guid, parent_guid: padre.guid, position: 0 });
    await expectError('E_CONFLICT', () => c.call('code.move', { guid: padre.guid, parent_guid: nuevo.guid, position: 0 }));

    const add = await call('coding.add', { source_guid: x01.guid, start: 0, end: 5, code_guid: nuevo.guid });
    await expectError('E_INVALID_RANGE', () => c.call('coding.add', { source_guid: x01.guid, start: 5, end: 5, code_guid: nuevo.guid }));
    await expectError('E_INVALID_RANGE', () => c.call('coding.add', { source_guid: x01.guid, start: 0, end: x01.n_codepoints + 1, code_guid: nuevo.guid }));
    await call('selection.update', { guid: add.selection.guid, start: 1, end: 6 });

    const segs = (await call('segments.query', { code_guids: [nuevo.guid] })).segments;
    assert.equal(segs.length, 1);
    assert.equal(segs[0].code_path, `${padre.name} > Prueba 2`);
    assert.equal(segs[0].coder, 'Prueba');

    const hits = (await call('search.text', { query: '😀', source_guids: [x01.guid] })).hits;
    assert.equal(hits.length, 1);
    assert.equal(hits[0].end - hits[0].start, 1);
    assert.equal((await call('search.text', { query: 'PINGÜINO', ignore_case: true })).hits.length, 1);

    const note = (await call('note.save', { text: 'Idea', targets: [{ type: 'code', guid: nuevo.guid }] })).note;
    assert.equal((await call('note.list', { target_guid: nuevo.guid })).notes.length, 1);
    await call('note.save', { guid: note.guid, text: 'Idea editada' });
    await call('note.delete', { guid: note.guid });

    await call('coding.remove', { guid: add.coding.guid });
    const otro = (await call('code.create', { name: 'Otro' })).code;
    await call('coding.add', { source_guid: x01.guid, start: 0, end: 3, code_guid: otro.guid });
    // Un tramo con ambos códigos: la duplicada se borra y no cuenta en moved.
    await call('coding.add', { source_guid: x01.guid, start: 10, end: 12, code_guid: otro.guid });
    await call('coding.add', { source_guid: x01.guid, start: 10, end: 12, code_guid: nuevo.guid });
    assert.equal((await call('code.merge', { from_guid: otro.guid, into_guid: nuevo.guid })).moved, 1);
    assert.equal((await call('segments.query', { code_guids: [nuevo.guid] })).segments.length, 2);
    assert.equal((await call('code.delete', { guid: nuevo.guid })).affected_codings, 2);

    const ch = (await call('project.changes', { since: rev0 })).changes;
    assert.deepEqual(ch.sources, [x01.guid]);
    assert.equal(ch.codes, true);
    assert.equal(ch.notes, true);
    const desde0 = (await call('project.changes', { since: 0 })).changes;
    assert.equal(desde0.full_reload, false);
    assert.equal(desde0.sources.length, 5);
    assert.equal((await call('project.changes', { since: c.revision + 10 })).changes.full_reload, true);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qda-'));
    fs.writeFileSync(path.join(dir, 'E99.txt'), '﻿uno\r\ndos\r\n');
    fs.writeFileSync(path.join(dir, 'x.pdf'), '');
    const rep = (await call('source.import', { paths: [path.join(dir, 'E99.txt'), path.join(dir, 'x.pdf'), path.join(dir, 'no.txt')] })).report;
    assert.equal(rep.imported.length, 1);
    assert.equal(rep.imported[0].n_codepoints, 8);
    assert.equal(rep.skipped.length, 2);

    await call('project.create', { path: path.join(dir, 'nuevo.qda'), name: 'Nuevo', user: 'Prueba' });
    assert.equal((await call('source.list', {})).sources.length, 0);

    assert.deepEqual([...covered].sort(), [...METHOD_NAMES].sort(), 'deben cubrirse los 20 métodos');
  });

  test('cada escritura sube la revisión en uno', async () => {
    await call('project.open', { path: ref, user: 'Prueba' });
    const r0 = c.revision;
    const code = (await call('code.create', { name: 'Rev' })).code;
    assert.equal(c.revision, r0 + 1);
    await call('code.update', { guid: code.guid, fields: { color: null } });
    assert.equal(c.revision, r0 + 2);
    await call('source.list', {});
    assert.equal(c.revision, r0 + 2);
  });

  test('solo lectura rechaza escrituras con E_READ_ONLY', async () => {
    await call('project.open', { path: ref, user: 'Prueba' });
    srv.project.setReadOnly(true);
    await expectError('E_READ_ONLY', () => c.call('code.create', { name: 'No' }));
    srv.project.setReadOnly(false);
  });

  test('errores de validación', async () => {
    await call('project.open', { path: ref, user: 'Prueba' });
    await expectError('E_VALIDATION', () => c.call('source.get', { guid: 'no-es-guid' }));
    await expectError('E_NOT_FOUND', () => c.call('source.get', { guid: '00000000-0000-4000-8000-000000000000' }));
    await expectError('E_VALIDATION', () => c.call('code.create', { name: 'C', color: 'rojo' }));
    await expectError('E_NOT_FOUND', () => c.call('project.open', { path: '/no/existe', user: 'x' }));
  });
});
