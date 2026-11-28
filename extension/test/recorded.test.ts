/**
 * Respuestas grabadas por el núcleo R (contract/recorded/): validan contra el
 * contrato, y el simulador produce la misma forma y los mismos datos de
 * referencia que el núcleo real.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import Ajv from 'ajv';
import { QdaClient } from '../src/rpc/client';
import { ERROR_CODES, METHOD_NAMES } from '../src/rpc/types';
import { loadReference } from '../src/mock/reference';
import { MockServer, startMockServer } from '../src/mock/server';
import { MockProject } from '../src/mock/store';
import { loadContract, referenceDir, repoRoot } from './helpers';

const dir = path.join(repoRoot(), 'contract', 'recorded');
const contract = loadContract();
const ajv = new Ajv({ strict: false, allErrors: true });
const compile = (schema: object) => ajv.compile({ ...schema, components: contract.components });
const read = (f: string) => JSON.parse(fs.readFileSync(f, 'utf8'));
const recorded = (m: string) => read(path.join(dir, `${m}.json`)).response.result;

/** Conjunto de claves de cada objeto, por ruta, sin índices de listas. */
function shape(v: unknown, p = '$', out = new Map<string, Set<string>>()): Map<string, Set<string>> {
  if (Array.isArray(v)) v.forEach((x) => shape(x, `${p}[]`, out));
  else if (v && typeof v === 'object') {
    const s = out.get(p) ?? new Set<string>();
    for (const [k, x] of Object.entries(v)) { s.add(k); shape(x, `${p}.${k}`, out); }
    out.set(p, s);
  }
  return out;
}

describe('respuestas grabadas', { skip: !fs.existsSync(dir) && 'sin contract/recorded/' }, () => {
  test('hay una por método y todas validan contra el contrato', () => {
    for (const m of METHOD_NAMES) {
      const rec = read(path.join(dir, `${m}.json`));
      assert.equal(rec.request.method, m);
      assert.equal(rec.response.id, rec.request.id);
      const v = compile(contract.methods.find((x: any) => x.name === m).result.schema);
      assert.ok(v(rec.response.result), `${m}: ${ajv.errorsText(v.errors)}`);
    }
  });

  test('los errores grabados traen ErrorData y el código numérico del contrato', () => {
    const v = compile({ $ref: '#/components/schemas/ErrorData' });
    for (const f of fs.readdirSync(path.join(dir, 'errores'))) {
      const err = read(path.join(dir, 'errores', f)).response.error;
      const code = path.basename(f, '.json');
      assert.equal(err.data.code, code);
      assert.equal(err.code, (ERROR_CODES as any)[code]);
      assert.ok(v(err.data), `${f}: ${ajv.errorsText(v.errors)}`);
    }
  });

  describe('el simulador coincide con el núcleo', () => {
    let srv: MockServer;
    let c: QdaClient;
    before(async () => {
      const ref = referenceDir();
      const project = new MockProject();
      project.registerOpenable(ref, (p) => loadReference(p, ref, { cases: false }));
      srv = await startMockServer({ project });
      c = new QdaClient({ baseUrl: srv.url, token: srv.token });
      await c.call('project.open', { path: ref, user: 'Referencia' });
    });
    after(() => srv.close());

    const sameShape = (method: string, mine: unknown, theirs: unknown) => {
      const a = shape(mine); const b = shape(theirs);
      for (const [p, keys] of b) {
        if (!a.has(p)) continue; // listas vacías de un lado
        // El simulador ya habla 0.2: puede traer campos opcionales nuevos, pero no le falta ninguno.
        const missing = [...keys].filter((k) => !a.get(p)!.has(k));
        assert.deepEqual(missing, [], `${method} ${p}`);
      }
    };

    test('source.list: mismas fuentes, largos y codificaciones', async () => {
      const mine = await c.call('source.list', {});
      const theirs = recorded('source.list');
      sameShape('source.list', mine, theirs);
      const pick = (r: any) => r.sources.map((s: any) => [s.name, s.n_codepoints, s.n_codings]).sort();
      assert.deepEqual(pick(mine), pick(theirs));
    });

    test('code.list: mismo árbol, con la misma forma', async () => {
      const mine = await c.call('code.list', {});
      const theirs = recorded('code.list');
      sameShape('code.list', mine, theirs);
      const flat = (cs: any[], pre = ''): string[] => cs.flatMap((x) => [`${pre}${x.name}#${x.position}`, ...flat(x.children ?? [], `${pre}${x.name} > `)]);
      assert.deepEqual(flat(mine.codes).sort(), flat(theirs.codes).sort());
    });

    test('segments.query, source.get y search.text: misma forma', async () => {
      const sources = (await c.call('source.list', {})).sources;
      sameShape('segments.query', await c.call('segments.query', {}), recorded('segments.query'));
      const name = recorded('source.get').source.name;
      sameShape('source.get', await c.call('source.get', { guid: sources.find((s) => s.name === name)!.guid }), recorded('source.get'));
      const q = read(path.join(dir, 'search.text.json')).request.params;
      const mine = await c.call('search.text', { query: q.query, ignore_case: q.ignore_case });
      sameShape('search.text', mine, recorded('search.text'));
      if (!q.source_guids) {
        const pick = (r: any) => r.hits.map((h: any) => [h.source_name, h.start, h.end, h.context]).sort();
        assert.deepEqual(pick(mine), pick(recorded('search.text')));
      }
    });
  });
});
