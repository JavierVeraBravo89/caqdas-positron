/**
 * Métodos de la etapa A del contrato 0.2 en el simulador: cada respuesta
 * valida contra su esquema, los ejemplos del contrato tienen la misma forma, y
 * los análisis dan números comprobables a mano sobre el proyecto de referencia.
 */
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import Ajv from 'ajv';
import { QdaClient, QdaError } from '../src/rpc/client';
import { ERROR_CODES, MethodName, Methods, NOT_IMPLEMENTED, STAGE_A_METHODS } from '../src/rpc/types';
import { loadReference } from '../src/mock/reference';
import { MockServer, startMockServer } from '../src/mock/server';
import { MockProject } from '../src/mock/store';
import { rCall } from '../src/mock/stageA';
import { writeXlsx, zipStore } from '../src/mock/xlsx';
import { loadContract02, referenceDir } from './helpers';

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
    if (code !== NOT_IMPLEMENTED) assert.equal(e.rpcCode, (ERROR_CODES as any)[code]);
    return e;
  }
  assert.fail(`se esperaba ${code}`);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qda-a-'));
const file = (name: string, content: string | Buffer) => { const f = path.join(dir, name); fs.writeFileSync(f, content); return f; };

describe('etapa A en el simulador', () => {
  const ref = referenceDir();
  before(async () => {
    const project = new MockProject();
    project.registerOpenable(ref, (p) => loadReference(p, ref));
    srv = await startMockServer({ project, contract });
    c = new QdaClient({ baseUrl: srv.url, token: srv.token });
  });
  after(() => srv.close());

  test('los ejemplos del contrato validan y el simulador da la misma forma', async () => {
    await call('project.open', { path: ref, user: 'Prueba' });
    for (const m of contract.methods.filter((x: any) => x.examples && x['x-stage'] === 'A')) {
      for (const ex of m.examples) assert.ok(validators.get(m.name)!(ex.result.value), `${m.name} (ejemplo)`);
    }
    const ex = (name: string) => contract.methods.find((m: any) => m.name === name).examples[0].result.value;
    const keys = (o: object) => Object.keys(o).sort();
    const cases = await call('case.list', {});
    assert.deepEqual(keys(cases.cases[0]), keys(ex('case.list').cases[0]));
    assert.deepEqual(cases.cases.map((x) => x.name), ['P01', 'P02', 'P03', 'P04']);
    assert.deepEqual(cases.cases[0].values, { Edad: 64, Sexo: 'F' });
    const vars = await call('variable.list', {});
    assert.deepEqual(vars.variables.find((v) => v.name === 'Sexo')!.levels, ['F', 'M']);
    const fr = await call('analysis.frequencies', { group_by: 'none' });
    assert.deepEqual(keys(fr.rows[0]), keys(ex('analysis.frequencies').rows[0]));
    assert.equal(fr.r_call, 'codifica::qda_frequencies(p)');
    const co = await call('analysis.cooccurrence', { mode: 'overlap' });
    assert.equal(co.r_call, 'codifica::qda_cooccurrence(p)');
  });

  test('casos y variables: crear, asignar, valores, cambio de tipo, borrar', async () => {
    await call('project.open', { path: ref, user: 'Prueba' });
    const { sources } = await call('source.list', {});
    const x01 = sources.find((s) => s.name === 'X01-caracteres.txt')!;
    assert.deepEqual(x01.case_guids, []);
    const k = (await call('case.save', { name: 'P99', description: 'prueba' })).case;
    await expectError('E_CONFLICT', () => c.call('case.save', { name: 'P01' }));
    const asg = (await call('case.assign', { case_guid: k.guid, add: [{ type: 'source', guid: x01.guid }] })).case;
    assert.deepEqual(asg.source_guids, [x01.guid]);
    const seg = (await call('segments.query', { source_guids: [sources[0].guid] })).segments[0];
    const k2 = (await call('case.assign', { case_guid: k.guid, add: [{ type: 'selection', guid: seg.selection_guid }] })).case;
    assert.equal(k2.n_selections, 1);
    const ren = (await call('case.save', { guid: k.guid, name: 'P99b' })).case;
    assert.equal(ren.description, 'prueba');

    const v = (await call('variable.save', { name: 'Zona', type: 'Text' })).variable;
    assert.equal((await call('variable.setValues', { values: [{ variable_guid: v.guid, target_type: 'case', target_guid: k.guid, value: 'Norte' }] })).updated, 1);
    await expectError('E_VALIDATION', () => c.call('variable.save', { guid: v.guid, name: 'Zona', type: 'Integer' }));
    const n = (await call('variable.save', { name: 'Hijos', type: 'Text' })).variable;
    await call('variable.setValues', { values: [{ variable_guid: n.guid, target_type: 'case', target_guid: k.guid, value: '2' }] });
    const conv = (await call('variable.save', { guid: n.guid, name: 'Hijos', type: 'Integer' })).variable;
    assert.equal(conv.type, 'Integer');
    assert.equal((await call('case.list', {})).cases.find((x) => x.guid === k.guid)!.values.Hijos, 2);
    await expectError('E_VALIDATION', () => c.call('variable.setValues', { values: [{ variable_guid: n.guid, target_type: 'case', target_guid: k.guid, value: 'dos' }] }));
    await call('variable.setValues', { values: [{ variable_guid: n.guid, target_type: 'case', target_guid: k.guid, value: null }] });
    assert.equal((await call('variable.list', {})).variables.find((x) => x.guid === n.guid)!.n_values, 0);
    await call('variable.delete', { guid: n.guid });
    await call('case.assign', { case_guid: k.guid, remove: [{ type: 'source', guid: x01.guid }] });
    await call('note.save', { text: 'memo de caso', targets: [{ type: 'case', guid: k.guid }] });
    assert.equal((await call('case.delete', { guid: k.guid })).removed, k.guid);
    await expectError('E_NOT_FOUND', () => c.call('case.assign', { case_guid: k.guid, add: [] }));
  });

  test('análisis sobre el proyecto de referencia', async () => {
    await call('project.open', { path: ref, user: 'Prueba' });
    const codes = (await call('code.list', {})).codes;
    const flat = (cs: typeof codes): typeof codes => cs.flatMap((x) => [x, ...flat(x.children ?? [])]);
    const byName = new Map(flat(codes).map((x) => [x.name, x]));
    const olvido = byName.get('Olvido')!; const barreras = byName.get('Barreras')!;

    const fr = await call('analysis.frequencies', {});
    assert.equal(fr.rows.length, 13);
    assert.equal(fr.rows.reduce((a, r) => a + r.n_codings, 0), 26);
    const bySrc = await call('analysis.frequencies', { group_by: 'source', filter: { code_guids: [olvido.guid] } });
    assert.ok(bySrc.rows.every((r) => r.code_guid === olvido.guid && r.group_label));
    assert.equal(bySrc.rows.reduce((a, r) => a + r.n_codings, 0), fr.rows.find((r) => r.code_guid === olvido.guid)!.n_codings);
    assert.match(bySrc.r_call!, /^codifica::qda_frequencies\(p, filter = list\(code_guids = c\("[0-9a-f-]+"\)\), group_by = "source"\)$/);
    const sexo = (await call('variable.list', {})).variables.find((v) => v.name === 'Sexo')!;
    const byVar = await call('analysis.frequencies', { group_by: 'variable', variable_guid: sexo.guid });
    assert.ok(byVar.rows.some((r) => r.group_key === 'NA' && r.group_label === '(sin valor)'), 'X01 no tiene caso');
    // Los subcódigos entran con el padre.
    const sub = await call('analysis.frequencies', { filter: { code_guids: [barreras.guid] } });
    assert.equal(sub.rows.length, 6);
    assert.equal((await call('analysis.frequencies', { filter: { code_guids: [barreras.guid], include_descendants: false } })).rows.length, 1);

    const co = await call('analysis.cooccurrence', { include_pairs: true });
    for (const cell of co.cells) {
      assert.ok(cell.code_a < cell.code_b && cell.n > 0 && cell.jaccard > 0 && cell.jaccard <= 1);
      assert.equal(cell.selection_pairs!.length, cell.n);
    }
    const near = await call('analysis.cooccurrence', { mode: 'proximity', distance: 100 });
    assert.ok(near.cells.reduce((a, x) => a + x.n, 0) >= co.cells.reduce((a, x) => a + x.n, 0));
    assert.equal(near.r_call, 'codifica::qda_cooccurrence(p, mode = "proximity")');
    await call('analysis.cooccurrence', { mode: 'same_case' });

    const mx = await call('analysis.matrix', { columns: 'source' });
    assert.equal(mx.cells.length, mx.rows.length * mx.columns.length, 'todas las celdas, incluidos ceros');
    assert.equal(mx.cells.reduce((a, x) => a + x.n_codings, 0), 26);
    const mv = await call('analysis.matrix', { columns: 'variable', variable_guid: sexo.guid });
    assert.deepEqual(mv.columns.map((x) => x.key), ['F', 'M', 'NA']);
    await call('analysis.matrix', { columns: 'case' });
    await call('analysis.matrix', { columns: 'user' });
    await expectError('E_VALIDATION', () => c.call('analysis.matrix', { columns: 'variable' }));

    const net = await call('analysis.network', {});
    assert.equal(net.nodes.length, 13);
    assert.equal(net.edges.filter((e) => e.kind === 'hierarchy').length, 9);
    const heavy = await call('analysis.network', { min_weight: 50 });
    assert.equal(heavy.edges.filter((e) => e.kind === 'cooccurrence').length, 0);

    const w = await call('analysis.words', { top: 5 });
    assert.equal(w.words.length, 5);
    assert.ok(w.words.every((x) => x.word.length >= 3 && !['que', 'por', 'una'].includes(x.word)));
    const wc = await call('analysis.words', { scope: 'codings', filter: { code_guids: [olvido.guid] }, extra_stopwords: ['pastilla'], top: 0 });
    assert.ok(wc.n_tokens > 0 && !wc.words.some((x) => x.word === 'pastilla'));

    for (const [method, params] of [['analysis.frequencies', { group_by: 'source' }], ['analysis.matrix', { columns: 'case' }], ['segments.query', {}], ['analysis.words', {}], ['analysis.cooccurrence', {}]] as const) {
      for (const format of ['csv', 'xlsx'] as const) {
        const out = path.join(dir, `${method}.${format}`);
        assert.equal((await call('analysis.export', { method, params, path: out, format })).path, out);
        assert.ok(fs.statSync(out).size > 50);
      }
    }
    // El xlsx exportado se vuelve a leer como planilla.
    const back = await call('table.preview', { path: path.join(dir, 'analysis.frequencies.xlsx') });
    assert.deepEqual(back.preview.columns.map((x) => x.name).slice(0, 3), ['codigo', 'ruta', 'grupo']);
    assert.match(fs.readFileSync(path.join(dir, 'segments.query.csv'), 'utf8'), /^﻿fuente,codigo,ruta/);
  });

  test('importación de documentos con formato', async () => {
    await call('project.open', { path: ref, user: 'Prueba' });
    const docx = file('entrevista.docx', zipStore([['word/document.xml', '<w:document><w:body><w:p><w:r><w:t>Entrevistadora: ¿Cómo toma sus remedios?</w:t></w:r></w:p><w:p><w:r><w:t xml:space="preserve">Con </w:t></w:r><w:r><w:t>agua &amp; calma.</w:t></w:r></w:p></w:body></w:document>']]));
    const odt = file('notas.odt', zipStore([['content.xml', '<office:document-content><office:body><office:text><text:h>Título</text:h><text:p>Uno<text:s/>dos</text:p></office:text></office:body></office:document-content>']]));
    const srt = file('grupo.srt', '1\n00:00:01,000 --> 00:00:03,000\nAna: Hola a todos.\n\n2\n00:01:05,500 --> 00:01:07,000\nLuis: Buenas.\n');
    const vtt = file('focal.vtt', 'WEBVTT\n\n00:02.000 --> 00:04.000\n<v Marta>Yo creo que sí.\n');
    const html = file('nota.html', '<html><head><style>p{}</style></head><body><h1>Nota</h1><p>Primera&nbsp;línea<br>segunda</p></body></html>');
    const rtf = file('carta.rtf', '{\\rtf1\\ansi{\\fonttbl{\\f0 Arial;}}\\f0 Querida Ana,\\par Saludos \\u233?l.\\par}');

    const pv = await call('source.importPreview', { path: docx });
    assert.equal(pv.preview.format, 'docx');
    assert.equal(pv.preview.text_head, 'Entrevistadora: ¿Cómo toma sus remedios?\n\nCon agua & calma.\n');
    assert.equal((await call('source.importPreview', { path: srt })).preview.text_head, '[00:00:01] Ana: Hola a todos.\n[00:01:05] Luis: Buenas.\n');
    assert.equal((await call('source.importPreview', { path: vtt })).preview.text_head, '[00:00:02] Marta: Yo creo que sí.\n');
    assert.equal((await call('source.importPreview', { path: odt })).preview.text_head, 'Título\n\nUno dos\n');
    assert.equal((await call('source.importPreview', { path: html })).preview.text_head, 'Nota\n\nPrimera línea\nsegunda\n');
    assert.match((await call('source.importPreview', { path: rtf })).preview.text_head, /Querida Ana,\nSaludos él\./);
    await expectError('E_UNSUPPORTED_FORMAT', () => c.call('source.importPreview', { path: file('foto.jpg', 'x') }));
    await expectError('E_EMPTY_IMPORT', () => c.call('source.importPreview', { path: file('vacio.txt', '  \n') }));
    const dep = await expectError('E_MISSING_DEPENDENCY', () => c.call('source.importPreview', { path: file('escaneo.pdf', '%PDF') }));
    assert.equal((dep as QdaError).details?.dependency, 'pdftools');

    const p01 = (await call('case.list', {})).cases[0];
    const rep = (await call('source.import', { paths: [docx, odt, srt, vtt, html, rtf, path.join(dir, 'escaneo.pdf')], case_guid: p01.guid })).report;
    assert.equal(rep.imported.length, 6);
    assert.equal(rep.skipped.length, 1);
    assert.ok(rep.imported.every((s) => s.case_guids!.includes(p01.guid)));
    assert.deepEqual(rep.imported.map((s) => s.original_format), ['docx', 'odt', 'srt', 'vtt', 'html', 'rtf']);
    assert.equal(rep.warnings?.length, 1);
  });

  test('planillas: CSV y Excel a casos, fuentes y variables', async () => {
    await call('project.open', { path: ref, user: 'Prueba' });
    const csv = file('encuesta.csv', 'id;edad;rural;opinion;sugerencia\nR1;34;sí;"Me atienden bien; rápido";Más horas\nR2;51;no;Muy lejos;\nR3;x;no;Caro;Bajar precios\n;40;no;Sin id;\n');
    const pv = (await call('table.preview', { path: csv })).preview;
    assert.equal(pv.n_rows, 4);
    assert.deepEqual(pv.columns.map((x) => [x.name, x.inferred_type]), [['id', 'Text'], ['edad', 'Text'], ['rural', 'Boolean'], ['opinion', 'Text'], ['sugerencia', 'Text']]);
    assert.equal(pv.columns[0].n_missing, 1);
    const rep = (await call('table.import', {
      spec: { path: csv, id_column: 'id', text_columns: ['opinion', 'sugerencia'], variable_columns: [{ column: 'edad', type: 'Integer' }, { column: 'rural', type: 'Boolean' }], source_naming: 'per_cell' },
    })).report;
    assert.equal(rep.cases_created, 2);
    assert.deepEqual(rep.sources.map((s) => s.name), ['R1 – opinion', 'R1 – sugerencia', 'R2 – opinion']);
    assert.deepEqual(rep.skipped_rows.map((r) => r.row), [4, 5]);
    const r1 = (await call('case.list', {})).cases.find((x) => x.name === 'R1')!;
    assert.deepEqual(r1.values, { edad: 34, rural: true });

    const xlsx = path.join(dir, 'grupos.xlsx');
    writeXlsx(xlsx, ['codigo', 'relato', 'Edad'], [['P01', 'Relato largo del grupo.', 64], ['G2', 'Otro relato.', 30]]);
    const xp = (await call('table.preview', { path: xlsx })).preview;
    assert.deepEqual(xp.sheets, ['datos']);
    assert.equal(xp.columns[2].inferred_type, 'Integer');
    const xr = (await call('table.import', { spec: { path: xlsx, sheet: 'datos', id_column: 'codigo', text_columns: ['relato'], variable_columns: [{ column: 'Edad', type: 'Integer' }], source_naming: 'per_row' } })).report;
    assert.equal(xr.cases_updated, 1, 'P01 ya existía');
    assert.equal(xr.cases_created, 1);
    assert.equal((await call('source.get', { guid: xr.sources[0].guid })).source.text, 'relato\n\nRelato largo del grupo.');
    await expectError('E_EMPTY_IMPORT', () => c.call('table.import', { spec: { path: xlsx, id_column: 'codigo', text_columns: [], variable_columns: [{ column: 'relato', type: 'Integer' }], source_naming: 'per_row' } }));
    await expectError('E_VALIDATION', () => c.call('table.import', { spec: { path: xlsx, id_column: 'no_existe', text_columns: ['relato'], variable_columns: [], source_naming: 'per_row' } }));
    await expectError('E_NOT_FOUND', () => c.call('table.preview', { path: xlsx, sheet: 'otra' }));
    await expectError('E_UNSUPPORTED_FORMAT', () => c.call('table.preview', { path: file('viejo.xls', 'x') }));
  });

  test('libro de códigos REFI-QDA: exportar e importar sin pérdida', async () => {
    await call('project.open', { path: ref, user: 'Prueba' });
    const before = (await call('code.list', {})).codes;
    const qdc = path.join(dir, 'libro.qdc');
    await call('codebook.exportQdc', { path: qdc });
    assert.match(fs.readFileSync(qdc, 'utf8'), /<CodeBook xmlns="urn:QDA-XML:codebook:1.0"/);
    const imp = await call('codebook.importQdc', { path: qdc });
    assert.equal(imp.codes.length, 13);
    const strip = (cs: any[]): any[] => cs.map((x) => ({ guid: x.guid, name: x.name, color: x.color, description: x.description, is_codable: x.is_codable, children: strip(x.children ?? []) }));
    assert.deepEqual(strip((await call('code.list', {})).codes), strip(before));
    const other = file('otro.qdc', '<?xml version="1.0"?><CodeBook xmlns="urn:QDA-XML:codebook:1.0"><Codes><Code guid="d1e2f3a4-0000-4000-8000-000000000001" name="Nuevo" isCodable="true" color="#00FF00"><Code guid="mal" name="Hijo"/></Code></Codes></CodeBook>');
    const r = await call('codebook.importQdc', { path: other });
    assert.equal(r.codes.length, 2);
    assert.ok(r.warnings!.some((w) => /GUID inválido/.test(w)));
    await expectError('E_UNSUPPORTED_FORMAT', () => c.call('codebook.importQdc', { path: file('no.qdc', '<a/>') }));
  });

  test('cubre todos los métodos de la etapa A', () => {
    assert.deepEqual(STAGE_A_METHODS.filter((m) => !covered.has(m)), []);
  });

  test('un método de la etapa B, o uno que el núcleo no tiene, da E_NOT_IMPLEMENTED', async () => {
    await call('project.open', { path: ref, user: 'Prueba' });
    const post = await fetch(`${srv.url}/rpc`, { method: 'POST', headers: { Authorization: `Bearer ${srv.token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'query.run', params: {} }) });
    assert.equal(((await post.json()) as any).error.code, -32601);
    srv.project.disabled.add('analysis.words');
    const e = await expectError(NOT_IMPLEMENTED, () => c.call('analysis.words', {}));
    assert.match(e!.message, /aún no disponible/);
    srv.project.disabled.clear();
  });
});

describe('rCall', () => {
  test('omite los valores por omisión y escribe literales de R', () => {
    assert.equal(rCall('qda_words', { scope: 'sources', top: 20, extra_stopwords: ['a"b'] }, { scope: 'sources', top: 100 }), 'codifica::qda_words(p, top = 20, extra_stopwords = c("a\\"b"))');
    assert.equal(rCall('qda_matrix', { filter: {}, columns: 'case', x: true }), 'codifica::qda_matrix(p, columns = "case", x = TRUE)');
  });
});
