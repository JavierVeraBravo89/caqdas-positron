/**
 * Mapas conceptuales y relaciones entre códigos (etapa B del contrato 0.2) en
 * el simulador: cada respuesta valida contra su esquema, las reglas coinciden
 * con r/R/mapas.R y la forma coincide con las respuestas grabadas del núcleo.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import Ajv from 'ajv';
import { QdaClient, QdaError } from '../src/rpc/client';
import { ALL_METHODS, GraphEdge, GraphVertex, MethodName, Methods, STAGE_B_MAP_METHODS, WRITE_METHODS } from '../src/rpc/types';
import { loadReference } from '../src/mock/reference';
import { MockServer, startMockServer } from '../src/mock/server';
import { MockProject } from '../src/mock/store';
import { loadContract02, referenceDir, repoRoot } from './helpers';

const contract = loadContract02();
const ajv = new Ajv({ strict: false, allErrors: true });
const compile = (schema: object) => ajv.compile({ ...schema, components: contract.components });
const validators = new Map<string, ReturnType<typeof compile>>(contract.methods.map((m: any) => [m.name, compile(m.result.schema)]));
const covered = new Set<string>();

let srv: MockServer;
let c: QdaClient;
const call = async <M extends MethodName>(m: M, p: Methods[M]['params']) => {
  const r = await c.call(m, p);
  const v = validators.get(m)!;
  assert.ok(v(r), `${m}: ${ajv.errorsText(v.errors)}\n${JSON.stringify(r).slice(0, 500)}`);
  covered.add(m);
  return r;
};
async function expectError(code: string, fn: () => Promise<unknown>) {
  try { await fn(); } catch (e) {
    assert.ok(e instanceof QdaError, String(e));
    assert.equal(e.code, code, e.message);
    return e;
  }
  assert.fail(`se esperaba ${code}`);
}

const vtx = (target_type: GraphVertex['target_type'], target_guid: string | null, label: string, x = 0, y = 0, extra: Partial<GraphVertex> = {}): GraphVertex =>
  ({ guid: randomUUID(), target_type, target_guid, label, x, y, color: null, shape: 'rectangle', ...extra });
const edge = (from: string, to: string, extra: Partial<GraphEdge> = {}): GraphEdge =>
  ({ guid: randomUUID(), from, to, label: null, directed: true, relation_guid: null, ...extra });

describe('mapas conceptuales en el simulador', () => {
  const ref = referenceDir();
  let codes: Record<string, string> = {};
  before(async () => {
    const project = new MockProject();
    project.registerOpenable(ref, (p) => loadReference(p, ref));
    srv = await startMockServer({ project, contract });
    c = new QdaClient({ baseUrl: srv.url, token: srv.token });
  });
  after(() => srv.close());

  const open = async () => {
    await call('project.open', { path: ref, user: 'Prueba' });
    const flat: any[] = [];
    const walk = (xs: any[]) => { for (const x of xs) { flat.push(x); walk(x.children ?? []); } };
    walk((await c.call('code.list', {})).codes);
    codes = Object.fromEntries(flat.map((x) => [x.name, x.guid]));
  };

  test('los métodos están en la lista de la extensión y los que escriben, marcados', () => {
    for (const m of STAGE_B_MAP_METHODS) {
      assert.ok(ALL_METHODS.includes(m), m);
      const spec = contract.methods.find((x: any) => x.name === m);
      assert.ok(spec, `${m} no está en el contrato`);
      assert.equal(spec['x-stage'], 'B');
      assert.equal(WRITE_METHODS.has(m), !!spec['x-writes'], m);
    }
  });

  test('relaciones: crear, duplicado, actualizar y la red las muestra', async () => {
    await open();
    const a = codes['Olvido']; const b = codes['Rutinas y recordatorios'];
    const r = (await call('relation.save', { from_code: a, to_code: b, type: 'causa' })).relation;
    assert.equal(r.directed, true);
    assert.equal(r.n_graphs, 0);
    const dup = await expectError('E_CONFLICT', () => c.call('relation.save', { from_code: a, to_code: b, type: 'causa' }));
    assert.equal((dup as QdaError).details?.existing_guid, r.guid);
    await expectError('E_VALIDATION', () => c.call('relation.save', { from_code: a, to_code: a, type: 'x' }));
    await expectError('E_NOT_FOUND', () => c.call('relation.save', { from_code: a, to_code: randomUUID(), type: 'x' }));
    const r2 = (await call('relation.save', { guid: r.guid, from_code: a, to_code: b, type: 'se contrarresta con', directed: false })).relation;
    assert.equal(r2.type, 'se contrarresta con');
    assert.equal(r2.directed, false);
    assert.equal((await call('relation.list', { code_guid: a })).relations.length, 1);
    assert.equal((await call('relation.list', { code_guid: codes['Emociones'] })).relations.length, 0);
    const net = await call('analysis.network', { filter: { code_guids: [a, b] }, include: ['relation'] });
    assert.deepEqual(net.edges.map((e) => [e.kind, e.source, e.label, e.directed]), [['relation', a, 'se contrarresta con', false]]);
    const net2 = await call('analysis.network', { filter: { code_guids: [a, b] } });
    assert.ok(!net2.edges.some((e) => e.kind === 'relation'));
  });

  test('mapas: guardar, listar, reemplazar, seguir la relación y borrar', async () => {
    await open();
    const a = codes['Olvido']; const b = codes['Rutinas y recordatorios'];
    const { sources } = await c.call('source.list', {});
    const rel = (await call('relation.save', { from_code: a, to_code: b, type: 'causa' })).relation;
    const v = [vtx('code', a, 'Olvido', 10, 20, { color: '#FF0000' }), vtx('code', b, 'Rutinas', 200, 20),
      vtx('source', sources[0].guid, sources[0].name, 10, 200, { shape: 'ellipse' }), vtx('free', null, 'Idea suelta ñ', 200, 200, { shape: 'note' })];
    const e = [edge(v[0].guid, v[1].guid, { label: 'causa', relation_guid: rel.guid }), edge(v[2].guid, v[0].guid, { directed: false })];
    const g = (await call('graph.save', { name: 'Mapa 1', description: 'Primero', vertices: v, edges: e })).graph;
    assert.equal(g.vertices.length, 4);
    assert.equal(g.vertices[0].color, '#ff0000');
    assert.equal((await call('relation.list', {})).relations[0].n_graphs, 1);
    const list = (await call('graph.list', {})).graphs;
    assert.deepEqual(list.map((x) => [x.name, x.n_vertices]), [['Mapa 1', 4]]);
    const got = (await call('graph.get', { guid: g.guid })).graph;
    assert.equal(got.vertices.find((x) => x.target_type === 'free')!.target_guid, null);

    const g2 = (await call('graph.save', { guid: g.guid, name: 'Mapa 1 bis', vertices: v.slice(0, 2), edges: e.slice(0, 1) })).graph;
    assert.equal(g2.description, 'Primero');
    assert.equal(g2.vertices.length, 2);

    await call('relation.save', { guid: rel.guid, from_code: a, to_code: b, type: 'causa fuerte', directed: false });
    let ge = (await call('graph.get', { guid: g.guid })).graph.edges[0];
    assert.equal(ge.label, 'causa fuerte');
    assert.equal(ge.directed, false);
    await call('relation.delete', { guid: rel.guid });
    ge = (await call('graph.get', { guid: g.guid })).graph.edges[0];
    assert.equal(ge.relation_guid, null);
    assert.equal(ge.label, 'causa fuerte');

    const memo = (await call('note.save', { text: 'sobre el mapa', targets: [{ type: 'graph', guid: g.guid }] })).note;
    assert.equal(memo.targets[0].type, 'graph');
    assert.equal((await call('graph.delete', { guid: g.guid })).removed, g.guid);
    assert.equal((await call('graph.list', {})).graphs.length, 0);
    await expectError('E_NOT_FOUND', () => c.call('graph.get', { guid: g.guid }));
    await expectError('E_CONFLICT', () => c.call('graph.save', { guid: g.guid, name: 'x', vertices: [], edges: [] }));
  });

  test('mapas: validaciones como en el núcleo', async () => {
    await open();
    const a = codes['Olvido'];
    const ok = vtx('code', a, 'A');
    const bad = (x: Partial<GraphVertex>) => c.call('graph.save', { name: 'm', vertices: [{ ...ok, ...x } as GraphVertex], edges: [] });
    await expectError('E_VALIDATION', () => bad({ target_type: 'planeta' as any }));
    await expectError('E_NOT_FOUND', () => bad({ target_guid: randomUUID() }));
    await expectError('E_VALIDATION', () => bad({ target_type: 'free' }));
    await expectError('E_VALIDATION', () => bad({ color: 'rojo' }));
    await expectError('E_VALIDATION', () => bad({ shape: 'star' as any }));
    await expectError('E_VALIDATION', () => c.call('graph.save', { name: 'm', vertices: [ok, ok], edges: [] }));
    await expectError('E_VALIDATION', () => c.call('graph.save', { name: 'm', vertices: [ok], edges: [edge(ok.guid, randomUUID())] }));
    await expectError('E_VALIDATION', () => c.call('graph.save', { name: ' ', vertices: [ok], edges: [] }));
    await call('graph.save', { name: 'm', vertices: [ok], edges: [] });
    await expectError('E_CONFLICT', () => c.call('graph.save', { name: 'otro', vertices: [ok], edges: [] }));
  });

  test('la forma coincide con las respuestas grabadas del núcleo R', { skip: !fs.existsSync(path.join(repoRoot(), 'contract', 'recorded', 'graph.get.json')) && 'sin grabaciones' }, async () => {
    const rec = (m: string) => JSON.parse(fs.readFileSync(path.join(repoRoot(), 'contract', 'recorded', `${m}.json`), 'utf8')).response.result;
    const keys = (o: object) => Object.keys(o).sort();
    await open();
    const a = codes['Olvido']; const b = codes['Rutinas y recordatorios'];
    const rel = (await c.call('relation.save', { from_code: a, to_code: b, type: 'se contrarresta con' })).relation;
    const v = [vtx('code', a, 'Olvido'), vtx('free', null, 'idea')];
    const g = (await c.call('graph.save', { name: 'x', vertices: v, edges: [edge(v[0].guid, v[1].guid)] })).graph;
    const theirs = rec('graph.get').graph;
    assert.deepEqual(keys(g), keys(theirs));
    assert.deepEqual(keys(g.vertices[0]), keys(theirs.vertices[0]));
    assert.deepEqual(keys(g.edges[0]), keys(theirs.edges[0]));
    assert.deepEqual(keys(rel), keys(rec('relation.save').relation));
    assert.deepEqual(keys((await c.call('graph.list', {})).graphs[0]), keys(rec('graph.list').graphs[0]));
    for (const m of ['graph.get', 'graph.save', 'graph.list', 'graph.delete', 'relation.save', 'relation.list', 'relation.delete', 'analysis.network-relation']) {
      const spec = m === 'analysis.network-relation' ? 'analysis.network' : m;
      assert.ok(validators.get(spec)!(rec(m)), `${m} (grabada): ${ajv.errorsText(validators.get(spec)!.errors)}`);
    }
    assert.ok(rec('analysis.network-relation').edges.some((e: any) => e.kind === 'relation'));
  });

  test('cubre todos los métodos de mapas', () => {
    assert.deepEqual(STAGE_B_MAP_METHODS.filter((m) => !covered.has(m)), []);
  });
});
