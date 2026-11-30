/**
 * Métodos de la etapa A del contrato 0.2 en el núcleo simulado: casos,
 * variables, importación de planillas y libros de códigos, y análisis.
 *
 * Donde el contrato no fija el detalle, sigue lo acordado con el hilo de
 * análisis del núcleo el 2026-11-28 (ver extension/LEEME.md): matrix trae
 * todas las celdas, incluidos ceros; sin valor de variable la clave es "NA" y
 * la etiqueta «(sin valor)»; mode por omisión overlap, distance 100,
 * min_weight 1, include hierarchy + cooccurrence; words por omisión scope
 * sources, stopwords es, min_length 3, top 100 (0 = todas). Cada resultado de
 * analysis.* trae r_call con la llamada de R que lo reproduce.
 */
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { sliceCodepoints } from '../positions';
import {
  AnalysisFilter, Case, CaseTarget, Cell, CodeRef, CooccurrenceCell, CooccurrenceMode, FrequencyRow, ImportFormat,
  MatrixCell, MatrixColumn, Methods, NetworkEdge, NetworkNode, TableColumn, TableImportSpec, Variable,
  VariableType, VARIABLE_TYPES, WordRow,
} from '../rpc/types';
import { csvField } from './csv';
import { childrenNamed, coerce, convertFile, escapeXml, FormatError, inferType, parseXml, readTable, XmlNode } from './formats';
import { STOPWORDS } from './stopwords';
import type { CaseRow, CodeRow, CodingRow, MockProject, SelectionRow, SourceRow } from './store';
import { arr, fail, guid, GUID_RE, now, RpcFailure, str } from './store';
import { relationNetworkEdges } from './stageB-mapas';
import { writeXlsx } from './xlsx';

type A = Pick<Methods,
  'source.importPreview' | 'table.preview' | 'table.import' | 'codebook.importQdc' | 'codebook.exportQdc'
  | 'case.list' | 'case.save' | 'case.delete' | 'case.assign'
  | 'variable.list' | 'variable.save' | 'variable.delete' | 'variable.setValues'
  | 'analysis.frequencies' | 'analysis.cooccurrence' | 'analysis.matrix' | 'analysis.network' | 'analysis.words' | 'analysis.export'>;

interface Unit { cd: CodingRow; sel: SelectionRow; src: SourceRow; code: CodeRow }

const NA = 'NA';
const NA_LABEL = '(sin valor)';

/** Literal de R (comillas dobles, como el núcleo). */
export function rLiteral(v: unknown): string {
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'string') return `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NA';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  if (Array.isArray(v)) return `c(${v.map(rLiteral).join(', ')})`;
  return `list(${Object.entries(v as object).map(([k, x]) => `${k} = ${rLiteral(x)}`).join(', ')})`;
}

/** codifica::fn(p, arg = valor, ...) con los argumentos que no son los de por omisión. */
export function rCall(fn: string, args: Record<string, unknown>, defaults: Record<string, unknown> = {}): string {
  const parts = ['p'];
  for (const [k, v] of Object.entries(args)) {
    if (v === undefined) continue;
    if (k === 'filter' && v && typeof v === 'object' && !Object.keys(v).length) continue;
    if (JSON.stringify(v) === JSON.stringify(defaults[k])) continue;
    parts.push(`${k} = ${rLiteral(v)}`);
  }
  return `codifica::${fn}(${parts.join(', ')})`;
}

const round = (x: number, d = 2) => Math.round(x * 10 ** d) / 10 ** d;

export function stageA(P: MockProject): { [M in keyof A]: (p: any) => A[M]['result'] } {
  const rev = () => P.revision;
  const liveCases = () => [...P.cases.values()].filter((c) => !c.deleted);
  const liveVars = () => [...P.variables.values()].filter((v) => !v.deleted);
  const liveCodes = () => [...P.codes.values()].filter((c) => !c.deleted);
  const valueKey = (v: string, t: string, g: string) => `${v}|${t}|${g}`;

  const caseOut = (c: CaseRow): Case => {
    const values: Record<string, Cell> = {};
    for (const v of liveVars()) {
      const x = P.values.get(valueKey(v.guid, 'case', c.guid));
      if (x && x.value !== null) values[v.name] = x.value;
    }
    return {
      guid: c.guid, name: c.name, description: c.description,
      source_guids: c.members.filter((m) => m.type === 'source').map((m) => m.guid),
      n_selections: c.members.filter((m) => m.type === 'selection').length,
      values, created_at: c.created_at, modified_at: c.modified_at,
    };
  };

  const varOut = (v: { guid: string; name: string; type: VariableType; description: string | null }): Variable => {
    const vals = [...P.values.values()].filter((x) => x.variable_guid === v.guid && x.value !== null);
    const out: Variable = { guid: v.guid, name: v.name, type: v.type, description: v.description, n_values: vals.length };
    if (v.type === 'Text' || v.type === 'Boolean') out.levels = [...new Set(vals.map((x) => String(x.value)))].sort().slice(0, 50);
    return out;
  };

  const liveCase = (g: unknown): CaseRow => {
    if (typeof g !== 'string' || !GUID_RE.test(g)) fail('E_VALIDATION', 'GUID de caso inválido.');
    const c = P.cases.get(g as string);
    if (!c || c.deleted) fail('E_NOT_FOUND', 'Caso inexistente.');
    return c!;
  };
  const liveVar = (g: unknown) => {
    if (typeof g !== 'string' || !GUID_RE.test(g)) fail('E_VALIDATION', 'GUID de variable inválido.');
    const v = P.variables.get(g as string);
    if (!v || v.deleted) fail('E_NOT_FOUND', 'Variable inexistente.');
    return v!;
  };

  /** Valor de una variable para un tramo: el de su fuente o el de alguno de sus casos. */
  const valuesFor = (varGuid: string, sel: SelectionRow): Cell[] => {
    const out: Cell[] = [];
    const sv = P.values.get(valueKey(varGuid, 'source', sel.source_guid));
    if (sv && sv.value !== null) out.push(sv.value);
    for (const cg of P.casesOfSelection(sel)) {
      const cv = P.values.get(valueKey(varGuid, 'case', cg));
      if (cv && cv.value !== null) out.push(cv.value);
    }
    return out;
  };

  const descendants = (g: string): string[] => {
    const out = [g];
    for (const c of liveCodes()) if (c.parent_guid === g) out.push(...descendants(c.guid));
    return out;
  };

  const checkFilter = (f: any): AnalysisFilter => {
    if (f === undefined) return {};
    if (!f || typeof f !== 'object' || Array.isArray(f)) fail('E_VALIDATION', 'filter debe ser un objeto.');
    const ok = ['code_guids', 'include_descendants', 'source_guids', 'case_guids', 'users', 'variable'];
    for (const k of Object.keys(f)) if (!ok.includes(k)) fail('E_VALIDATION', `Campo de filtro desconocido: ${k}`);
    for (const k of ['code_guids', 'source_guids', 'case_guids', 'users']) if (f[k] !== undefined) arr(f, k);
    if (f.variable !== undefined) liveVar(f.variable.variable_guid);
    return f;
  };

  /** Codificaciones vivas que pasan el filtro. */
  const units = (f: AnalysisFilter): Unit[] => {
    const codeSet = f.code_guids ? new Set(f.include_descendants === false ? f.code_guids : f.code_guids.flatMap(descendants)) : null;
    const srcSet = f.source_guids ? new Set(f.source_guids) : null;
    const caseSet = f.case_guids ? new Set(f.case_guids) : null;
    const userSet = f.users ? new Set(f.users) : null;
    const out: Unit[] = [];
    for (const cd of P.liveCodings()) {
      const sel = P.selections.get(cd.selection_guid)!;
      const src = P.sources.get(sel.source_guid)!;
      const code = P.codes.get(cd.code_guid)!;
      if (codeSet && !codeSet.has(code.guid)) continue;
      if (srcSet && !srcSet.has(src.guid)) continue;
      if (userSet && !userSet.has(cd.created_by)) continue;
      if (caseSet && !P.casesOfSelection(sel).some((c) => caseSet.has(c))) continue;
      if (f.variable) {
        const vs = valuesFor(f.variable.variable_guid, sel);
        const want = f.variable.values;
        const hit = vs.length ? vs.some((v) => want.some((w) => String(w) === String(v))) : want.includes(null);
        if (!hit) continue;
      }
      out.push({ cd, sel, src, code });
    }
    return out;
  };

  /** Códigos del análisis: los del filtro (con subcódigos) o todos los vivos, en orden del árbol. */
  const codesFor = (f: AnalysisFilter): CodeRow[] => {
    const ordered: CodeRow[] = [];
    const walk = (parent: string | null) => { for (const c of P.children(parent)) { ordered.push(c); walk(c.guid); } };
    walk(null);
    if (!f.code_guids) return ordered;
    const keep = new Set(f.include_descendants === false ? f.code_guids : f.code_guids.flatMap(descendants));
    return ordered.filter((c) => keep.has(c.guid));
  };

  const codeRef = (c: CodeRow): CodeRef => ({ code_guid: c.guid, code_name: c.name, code_path: P.codePath(c), color: c.color });
  const userName = (g: string) => P.users.get(g)?.name ?? g;

  type GroupBy = 'none' | 'source' | 'case' | 'user' | 'variable';
  /** Grupos de un tramo según la dimensión pedida: [clave, etiqueta]. */
  const groupsOf = (u: Unit, by: GroupBy, varGuid?: string): [string, string][] => {
    switch (by) {
      case 'source': return [[u.src.guid, u.src.name]];
      case 'user': return [[u.cd.created_by, userName(u.cd.created_by)]];
      case 'case': {
        const cs = P.casesOfSelection(u.sel);
        return cs.length ? cs.map((g) => [g, P.cases.get(g)!.name]) : [[NA, '(sin caso)']];
      }
      case 'variable': {
        const vs = [...new Set(valuesFor(varGuid!, u.sel).map(String))];
        return vs.length ? vs.map((v) => [v, v]) : [[NA, NA_LABEL]];
      }
      default: return [['', '']];
    }
  };

  const cooccurrence = (f: AnalysisFilter, mode: CooccurrenceMode, distance: number, includePairs: boolean) => {
    const us = units(f);
    const codes = codesFor(f).filter((c) => us.some((u) => u.code.guid === c.guid));
    const byCode = new Map<string, Unit[]>();
    for (const u of us) byCode.set(u.code.guid, [...(byCode.get(u.code.guid) ?? []), u]);
    const cells: CooccurrenceCell[] = [];
    const sorted = [...codes].sort((a, b) => (a.guid < b.guid ? -1 : 1));
    for (let i = 0; i < sorted.length; i++) {
      for (let j = i + 1; j < sorted.length; j++) {
        const A = byCode.get(sorted[i].guid) ?? []; const B = byCode.get(sorted[j].guid) ?? [];
        let n = 0; let union = 0;
        const pairs: string[][] = [];
        if (mode === 'same_source' || mode === 'same_case') {
          const keys = (xs: Unit[]) => new Set(xs.flatMap((u) => (mode === 'same_source' ? [u.src.guid] : P.casesOfSelection(u.sel))));
          const ka = keys(A); const kb = keys(B);
          n = [...ka].filter((k) => kb.has(k)).length;
          union = new Set([...ka, ...kb]).size;
        } else {
          const seen = new Set<string>();
          const hitA = new Set<string>(); const hitB = new Set<string>();
          for (const a of A) for (const b of B) {
            if (a.src.guid !== b.src.guid) continue;
            const gap = Math.max(a.sel.start, b.sel.start) - Math.min(a.sel.end, b.sel.end);
            const ok = mode === 'overlap' ? gap < 0 : gap <= distance;
            if (!ok) continue;
            const k = `${a.sel.guid}|${b.sel.guid}`;
            if (seen.has(k)) continue;
            seen.add(k); n++; hitA.add(a.cd.guid); hitB.add(b.cd.guid);
            pairs.push([a.sel.guid, b.sel.guid]);
          }
          union = A.length + B.length - Math.min(n, hitA.size, hitB.size);
        }
        if (n > 0) {
          const cell: CooccurrenceCell = { code_a: sorted[i].guid, code_b: sorted[j].guid, n, jaccard: round(union ? n / union : 0, 4) };
          if (includePairs) cell.selection_pairs = pairs;
          cells.push(cell);
        }
      }
    }
    return { codes, cells };
  };

  const MODES: CooccurrenceMode[] = ['overlap', 'proximity', 'same_source', 'same_case'];
  const checkMode = (m: unknown): CooccurrenceMode => {
    if (m === undefined) return 'overlap';
    if (!MODES.includes(m as CooccurrenceMode)) fail('E_VALIDATION', `mode inválido: ${m}`);
    return m as CooccurrenceMode;
  };

  const tokens = (text: string) => (text.toLocaleLowerCase('es').match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)?/gu) ?? []);

  const methods: { [M in keyof A]: (p: any) => A[M]['result'] } = {
    // ---------------------------------------------------------- importación
    'source.importPreview': (p) => {
      str(p, 'path');
      const conv = convert(p.path, p.format);
      const head = [...conv.text].slice(0, 2000).join('');
      return {
        revision: rev(),
        preview: { path: p.path, format: conv.format, n_codepoints: [...conv.text].length, text_head: head, warnings: conv.warnings },
      };
    },
    'table.preview': (p) => {
      str(p, 'path');
      const sheets = table(p.path);
      const sh = p.sheet === undefined ? sheets[0] : sheets.find((s) => s.name === p.sheet) ?? fail('E_NOT_FOUND', `No hay una hoja «${p.sheet}».`);
      const columns: TableColumn[] = sh.header.map((name, i) => {
        const col = sh.rows.map((r) => r[i]);
        const present = col.filter((v) => v !== null && v !== '');
        return {
          name, inferred_type: inferType(col), n_missing: col.length - present.length,
          n_distinct: new Set(present.map(String)).size, examples: [...new Set(present.map(String))].slice(0, 3).map((s) => s.slice(0, 80)),
        };
      });
      return { revision: rev(), preview: { path: p.path, sheets: sheets.map((s) => s.name), sheet: sh.name, n_rows: sh.rows.length, columns, rows: sh.rows.slice(0, 10) } };
    },
    'table.import': (p) => {
      P.writable();
      const spec = p.spec as TableImportSpec;
      if (!spec || typeof spec !== 'object') fail('E_VALIDATION', 'Falta spec.');
      str(spec, 'path'); str(spec, 'id_column');
      arr(spec, 'text_columns'); arr(spec, 'variable_columns');
      if (spec.source_naming !== 'per_cell' && spec.source_naming !== 'per_row') fail('E_VALIDATION', 'source_naming debe ser per_cell o per_row.');
      const sheets = table(spec.path);
      const sh = spec.sheet === undefined ? sheets[0] : sheets.find((s) => s.name === spec.sheet) ?? fail('E_NOT_FOUND', `No hay una hoja «${spec.sheet}».`);
      const col = (name: string) => { const i = sh.header.indexOf(name); if (i < 0) fail('E_VALIDATION', `La planilla no tiene la columna «${name}».`); return i; };
      const idI = col(spec.id_column);
      const textI = spec.text_columns.map((c) => [c, col(c)] as const);
      for (const v of spec.variable_columns) { col(v.column); if (!VARIABLE_TYPES.includes(v.type)) fail('E_VALIDATION', `Tipo inválido: ${v.type}`); }
      if (!textI.length && !spec.variable_columns.length) fail('E_VALIDATION', 'Elige al menos una columna de texto o de atributos.');
      // Variables: se reutilizan por nombre; si el tipo no coincide, falla.
      const vars = spec.variable_columns.map((v) => {
        const ex = liveVars().find((x) => x.name === v.column);
        if (ex && ex.type !== v.type) fail('E_VALIDATION', `La variable «${v.column}» ya existe con tipo ${ex.type}.`);
        return { ...v, i: col(v.column), row: ex ?? { guid: randomUUID(), name: v.column, type: v.type, description: null, deleted: false } };
      });
      let created = 0; let updated = 0;
      const sources: SourceRow[] = [];
      const skipped: { row: number; reason: string }[] = [];
      const names = new Set([...P.sources.values()].map((s) => s.name));
      const pending: (() => void)[] = [];
      sh.rows.forEach((r, k) => {
        const rowNo = k + 2; // fila de la planilla, contando el encabezado
        const id = r[idI] === null ? '' : String(r[idI]).trim();
        if (!id) { skipped.push({ row: rowNo, reason: 'Sin identificador.' }); return; }
        const vals: [typeof vars[number], Cell][] = [];
        for (const v of vars) {
          const c = coerce(r[v.i], v.type);
          if (c === undefined) { skipped.push({ row: rowNo, reason: `«${r[v.i]}» no es ${v.type} en la columna ${v.column}.` }); return; }
          vals.push([v, c]);
        }
        const texts = textI.map(([c, i]) => [c, r[i] === null ? '' : String(r[i])] as const).filter(([, t]) => t.trim());
        const newSources: [string, string][] = [];
        if (spec.source_naming === 'per_cell') for (const [c, t] of texts) newSources.push([`${id} – ${c}`, t]);
        else if (texts.length) newSources.push([id, texts.map(([c, t]) => `${c}\n\n${t}`).join('\n\n')]);
        for (const [n] of newSources) if (names.has(n)) { skipped.push({ row: rowNo, reason: `Ya existe una fuente «${n}».` }); return; }
        newSources.forEach(([n]) => names.add(n));
        pending.push(() => {
          let kase = liveCases().find((c) => c.name === id);
          if (kase) updated++; else {
            const t = now();
            kase = { guid: randomUUID(), name: id, description: null, deleted: false, members: [], created_at: t, modified_at: t };
            P.cases.set(kase.guid, kase); created++;
          }
          for (const [n, t] of newSources) {
            const s = P.addSource(n, t, path.extname(spec.path).slice(1).toLowerCase() || 'csv');
            sources.push(s);
            kase.members.push({ type: 'source', guid: s.guid });
          }
          for (const [v, c] of vals) {
            const key = valueKey(v.row.guid, 'case', kase.guid);
            if (c === null) P.values.delete(key); else P.values.set(key, { variable_guid: v.row.guid, target_type: 'case', target_guid: kase.guid, value: c });
          }
          kase.modified_at = now();
        });
      });
      if (!pending.length) fail('E_EMPTY_IMPORT', 'Ninguna fila se pudo importar.', { skipped_rows: skipped });
      for (const v of vars) P.variables.set(v.row.guid, v.row);
      pending.forEach((f) => f());
      P.bump({ sources: sources.map((s) => s.guid) });
      return {
        revision: rev(),
        report: { cases_created: created, cases_updated: updated, sources: sources.map((s) => P.sourceSummary(s)), variables: vars.map((v) => v.row.guid), skipped_rows: skipped },
      };
    },
    'codebook.importQdc': (p) => {
      P.writable();
      str(p, 'path');
      if (!fs.existsSync(p.path)) fail('E_NOT_FOUND', `No existe ${p.path}.`);
      const xml = fs.readFileSync(p.path, 'utf8');
      const root = parseXml(xml);
      const book = childrenNamed(root, 'CodeBook')[0] ?? fail('E_UNSUPPORTED_FORMAT', 'No es un libro de códigos REFI-QDA (.qdc).');
      const codesNode = childrenNamed(book, 'Codes')[0];
      if (!codesNode) fail('E_EMPTY_IMPORT', 'El libro de códigos no tiene códigos.');
      const warnings: string[] = [];
      const touched: CodeRow[] = [];
      const visit = (n: XmlNode, parent: string | null) => {
        for (const c of childrenNamed(n, 'Code')) {
          const g = (c.attrs.guid ?? '').toLowerCase();
          const name = c.attrs.name ?? '';
          if (!name) { warnings.push('Se omitió un código sin nombre.'); continue; }
          const color = /^#[0-9a-f]{6}$/i.test(c.attrs.color ?? '') ? c.attrs.color.toUpperCase() : null;
          if (c.attrs.color && !color) warnings.push(`Color no reconocido en «${name}»: ${c.attrs.color}`);
          const desc = childrenNamed(c, 'Description')[0]?.text.trim() || null;
          let row = GUID_RE.test(g) ? P.codes.get(g) : undefined;
          if (row && !row.deleted) {
            row.name = name; row.color = color; row.description = desc; row.is_codable = c.attrs.isCodable !== 'false'; P.touch(row);
            if (row.parent_guid !== parent) { row.parent_guid = parent; row.position = P.children(parent).length; }
          } else {
            const clash = P.children(parent).find((x) => x.name === name);
            if (clash) { warnings.push(`«${name}» ya existía en ese nivel; se usó el existente.`); row = clash; } else {
              if (g && !GUID_RE.test(g)) warnings.push(`GUID inválido en «${name}»; se generó otro.`);
              row = P.newCode(name, parent, color, desc, GUID_RE.test(g) ? g : undefined);
              row.is_codable = c.attrs.isCodable !== 'false';
            }
          }
          touched.push(row);
          visit(c, row.guid);
        }
      };
      visit(codesNode, null);
      if (!touched.length) fail('E_EMPTY_IMPORT', 'El libro de códigos no tiene códigos.');
      P.bump({ codes: true });
      return { revision: rev(), codes: touched.map((c) => P.codeOut(c)), warnings };
    },
    'codebook.exportQdc': (p) => {
      str(p, 'path');
      const lines = ['<?xml version="1.0" encoding="utf-8"?>', '<CodeBook xmlns="urn:QDA-XML:codebook:1.0" origin="CAQDAS abierto">', '  <Codes>'];
      const walk = (parent: string | null, ind: string) => {
        for (const c of P.children(parent)) {
          const attrs = `guid="${c.guid}" name="${escapeXml(c.name)}" isCodable="${c.is_codable}"${c.color ? ` color="${c.color}"` : ''}`;
          const kids = P.children(c.guid);
          if (!kids.length && !c.description) { lines.push(`${ind}<Code ${attrs}/>`); continue; }
          lines.push(`${ind}<Code ${attrs}>`);
          if (c.description) lines.push(`${ind}  <Description>${escapeXml(c.description)}</Description>`);
          walk(c.guid, ind + '  ');
          lines.push(`${ind}</Code>`);
        }
      };
      walk(null, '    ');
      lines.push('  </Codes>', '</CodeBook>', '');
      try { fs.writeFileSync(p.path, lines.join('\n'), 'utf8'); } catch (e) { fail('E_VALIDATION', `No se pudo escribir ${p.path}: ${(e as Error).message}`); }
      return { revision: rev(), path: p.path };
    },

    // ---------------------------------------------------------- casos
    'case.list': () => ({ revision: rev(), cases: liveCases().sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true })).map(caseOut) }),
    'case.save': (p) => {
      P.writable();
      str(p, 'name');
      const name = String(p.name).trim();
      let c = p.guid !== undefined ? (guid(p, 'guid'), P.cases.get(p.guid)) : undefined;
      if (c?.deleted) fail('E_NOT_FOUND', 'Caso borrado.');
      if (liveCases().some((x) => x.name === name && x.guid !== c?.guid)) fail('E_CONFLICT', `Ya existe un caso «${name}».`);
      const t = now();
      if (c) { c.name = name; if (p.description !== undefined) c.description = p.description; c.modified_at = t; } else {
        c = { guid: p.guid ?? randomUUID(), name, description: p.description ?? null, deleted: false, members: [], created_at: t, modified_at: t };
        P.cases.set(c.guid, c);
      }
      P.bump({});
      return { revision: rev(), case: caseOut(c) };
    },
    'case.delete': (p) => {
      P.writable();
      const c = liveCase(p.guid);
      c.deleted = true;
      P.bump({ sources: c.members.filter((m) => m.type === 'source').map((m) => m.guid) });
      return { revision: rev(), removed: c.guid };
    },
    'case.assign': (p) => {
      P.writable();
      const c = liveCase(p.case_guid);
      const check = (t: CaseTarget) => {
        if (!t || (t.type !== 'source' && t.type !== 'selection') || typeof t.guid !== 'string' || !GUID_RE.test(t.guid)) fail('E_VALIDATION', 'Miembro de caso inválido.');
        if (t.type === 'source' && !P.sources.has(t.guid)) fail('E_NOT_FOUND', 'Fuente inexistente.');
        if (t.type === 'selection' && !P.selections.has(t.guid)) fail('E_NOT_FOUND', 'Tramo inexistente.');
      };
      const add: CaseTarget[] = p.add ?? []; const remove: CaseTarget[] = p.remove ?? [];
      [...add, ...remove].forEach(check);
      const same = (a: CaseTarget, b: CaseTarget) => a.type === b.type && a.guid === b.guid;
      c.members = c.members.filter((m) => !remove.some((r) => same(r, m)));
      for (const a of add) if (!c.members.some((m) => same(m, a))) c.members.push({ type: a.type, guid: a.guid });
      c.modified_at = now();
      const srcs = [...add, ...remove].map((t) => (t.type === 'source' ? t.guid : P.selections.get(t.guid)!.source_guid));
      P.bump({ sources: [...new Set(srcs)] });
      return { revision: rev(), case: caseOut(c) };
    },

    // ---------------------------------------------------------- variables
    'variable.list': () => ({ revision: rev(), variables: liveVars().map(varOut) }),
    'variable.save': (p) => {
      P.writable();
      str(p, 'name');
      if (!VARIABLE_TYPES.includes(p.type)) fail('E_VALIDATION', `Tipo inválido: ${p.type}`);
      const name = String(p.name).trim();
      let v = p.guid !== undefined ? (guid(p, 'guid'), P.variables.get(p.guid)) : undefined;
      if (v?.deleted) fail('E_NOT_FOUND', 'Variable borrada.');
      if (liveVars().some((x) => x.name === name && x.guid !== v?.guid)) fail('E_CONFLICT', `Ya existe una variable «${name}».`);
      if (v && v.type !== p.type) {
        const mine = [...P.values.values()].filter((x) => x.variable_guid === v!.guid);
        const conv = mine.map((x) => [x, coerce(x.value, p.type)] as const);
        const bad = conv.find(([, c]) => c === undefined);
        if (bad) fail('E_VALIDATION', `No se puede convertir «${bad[0].value}» a ${p.type}.`);
        conv.forEach(([x, c]) => { x.value = c as Cell; });
      }
      if (v) { v.name = name; v.type = p.type; if (p.description !== undefined) v.description = p.description; } else {
        v = { guid: p.guid ?? randomUUID(), name, type: p.type, description: p.description ?? null, deleted: false };
        P.variables.set(v.guid, v);
      }
      P.bump({});
      return { revision: rev(), variable: varOut(v) };
    },
    'variable.delete': (p) => {
      P.writable();
      const v = liveVar(p.guid);
      v.deleted = true;
      for (const [k, x] of P.values) if (x.variable_guid === v.guid) P.values.delete(k);
      P.bump({});
      return { revision: rev(), removed: v.guid };
    },
    'variable.setValues': (p) => {
      P.writable();
      const list = arr(p, 'values') as any[];
      const ops = list.map((x) => {
        const v = liveVar(x?.variable_guid);
        if (x.target_type === 'case') liveCase(x.target_guid);
        else if (x.target_type === 'source') { if (!P.sources.has(x.target_guid)) fail('E_NOT_FOUND', 'Fuente inexistente.'); }
        else fail('E_VALIDATION', 'target_type debe ser case o source.');
        const val = x.value === null ? null : coerce(x.value, v.type);
        if (val === undefined || (x.value !== null && typeof x.value === 'object')) fail('E_VALIDATION', `«${x.value}» no es un valor ${v.type} válido para ${v.name}.`);
        return { key: valueKey(v.guid, x.target_type, x.target_guid), row: { variable_guid: v.guid, target_type: x.target_type, target_guid: x.target_guid, value: val as Cell } };
      });
      for (const o of ops) { if (o.row.value === null) P.values.delete(o.key); else P.values.set(o.key, o.row); }
      if (ops.length) P.bump({});
      return { revision: rev(), updated: ops.length };
    },

    // ---------------------------------------------------------- análisis
    'analysis.frequencies': (p) => {
      const f = checkFilter(p.filter);
      const by: GroupBy = p.group_by ?? 'none';
      if (!['none', 'source', 'case', 'user', 'variable'].includes(by)) fail('E_VALIDATION', `group_by inválido: ${by}`);
      if (by === 'variable') liveVar(p.variable_guid);
      const us = units(f);
      const rows: FrequencyRow[] = [];
      for (const c of codesFor(f)) {
        const mine = us.filter((u) => u.code.guid === c.guid);
        const groups = new Map<string, { label: string; us: Unit[] }>();
        if (by === 'none') groups.set('', { label: '', us: mine });
        for (const u of by === 'none' ? [] : mine) for (const [k, l] of groupsOf(u, by, p.variable_guid)) {
          const g = groups.get(k) ?? { label: l, us: [] };
          g.us.push(u); groups.set(k, g);
        }
        for (const [k, g] of groups) {
          rows.push({
            code_guid: c.guid, code_name: c.name, code_path: P.codePath(c),
            group_key: by === 'none' ? null : k, group_label: by === 'none' ? null : g.label,
            n_codings: g.us.length, n_sources: new Set(g.us.map((u) => u.src.guid)).size,
            n_cases: new Set(g.us.flatMap((u) => P.casesOfSelection(u.sel))).size,
            n_codepoints: [...new Map(g.us.map((u) => [u.sel.guid, u.sel.end - u.sel.start])).values()].reduce((a, b) => a + b, 0),
          });
        }
      }
      return { revision: rev(), rows, r_call: rCall('qda_frequencies', { filter: p.filter, group_by: p.group_by, variable_guid: p.variable_guid }, { group_by: 'none' }) };
    },
    'analysis.cooccurrence': (p) => {
      const f = checkFilter(p.filter);
      const mode = checkMode(p.mode);
      if (p.distance !== undefined && (!Number.isInteger(p.distance) || p.distance < 0)) fail('E_VALIDATION', 'distance debe ser un entero no negativo.');
      const r = cooccurrence(f, mode, p.distance ?? 100, !!p.include_pairs);
      return {
        revision: rev(), codes: r.codes.map(codeRef), cells: r.cells,
        r_call: rCall('qda_cooccurrence', { filter: p.filter, mode: p.mode, distance: p.distance, include_pairs: p.include_pairs }, { mode: 'overlap', distance: 100, include_pairs: false }),
      };
    },
    'analysis.matrix': (p) => {
      const f = checkFilter(p.filter);
      const kind = p.columns;
      if (!['source', 'case', 'variable', 'user'].includes(kind)) fail('E_VALIDATION', 'columns debe ser source, case, variable o user.');
      if (kind === 'variable') liveVar(p.variable_guid);
      const us = units(f);
      let columns: MatrixColumn[];
      const keysOf = (u: Unit): string[] => groupsOf(u, kind as GroupBy, p.variable_guid).map(([k]) => k);
      if (kind === 'source') columns = [...P.sources.values()].filter((s) => !f.source_guids || f.source_guids.includes(s.guid)).map((s) => ({ key: s.guid, label: s.name, type: 'source' }));
      else if (kind === 'case') {
        columns = liveCases().filter((c) => !f.case_guids || f.case_guids.includes(c.guid)).map((c) => ({ key: c.guid, label: c.name, type: 'case' }));
        if (us.some((u) => !P.casesOfSelection(u.sel).length)) columns.push({ key: NA, label: '(sin caso)', type: 'case' });
      } else if (kind === 'user') columns = [...new Set(us.map((u) => u.cd.created_by))].map((g) => ({ key: g, label: userName(g), type: 'user' }));
      else {
        const v = P.variables.get(p.variable_guid)!;
        const seen = [...new Set(us.flatMap((u) => valuesFor(v.guid, u.sel).map(String)))].sort((a, b) => a.localeCompare(b, 'es', { numeric: true }));
        columns = seen.map((x) => ({ key: x, label: `${v.name} = ${x}`, type: 'variable_value' }));
        if (us.some((u) => !valuesFor(v.guid, u.sel).length)) columns.push({ key: NA, label: NA_LABEL, type: 'variable_value' });
      }
      const rows = codesFor(f);
      const count = new Map<string, Unit[]>();
      for (const u of us) for (const k of keysOf(u)) {
        const key = `${u.code.guid}|${k}`;
        count.set(key, [...(count.get(key) ?? []), u]);
      }
      const n = (c: string, k: string) => count.get(`${c}|${k}`)?.length ?? 0;
      const rowTot = new Map(rows.map((r) => [r.guid, columns.reduce((a, col) => a + n(r.guid, col.key), 0)]));
      const colTot = new Map(columns.map((col) => [col.key, rows.reduce((a, r) => a + n(r.guid, col.key), 0)]));
      const cells: MatrixCell[] = [];
      for (const r of rows) for (const col of columns) {
        const x = n(r.guid, col.key);
        cells.push({
          code_guid: r.guid, column_key: col.key, n_codings: x,
          n_units: new Set((count.get(`${r.guid}|${col.key}`) ?? []).map((u) => u.sel.guid)).size,
          pct_row: round(rowTot.get(r.guid) ? (100 * x) / rowTot.get(r.guid)! : 0, 1),
          pct_col: round(colTot.get(col.key) ? (100 * x) / colTot.get(col.key)! : 0, 1),
        });
      }
      return { revision: rev(), rows: rows.map(codeRef), columns, cells, r_call: rCall('qda_matrix', { filter: p.filter, columns: p.columns, variable_guid: p.variable_guid }) };
    },
    'analysis.network': (p) => {
      const f = checkFilter(p.filter);
      const include: string[] = p.include ?? ['hierarchy', 'cooccurrence'];
      if (!Array.isArray(include) || include.some((x) => !['hierarchy', 'cooccurrence', 'relation'].includes(x))) fail('E_VALIDATION', 'include inválido.');
      const minW = p.min_weight ?? 1;
      if (!Number.isInteger(minW) || minW < 0) fail('E_VALIDATION', 'min_weight debe ser un entero no negativo.');
      const mode = checkMode(p.mode);
      const codes = codesFor(f);
      const ids = new Set(codes.map((c) => c.guid));
      const us = units(f);
      const nodes: NetworkNode[] = codes.map((c) => ({
        id: c.guid, code_guid: c.guid, label: c.name, color: c.color,
        n_codings: us.filter((u) => u.code.guid === c.guid).length,
        parent_id: c.parent_guid && ids.has(c.parent_guid) ? c.parent_guid : null,
      }));
      const edges: NetworkEdge[] = [];
      if (include.includes('hierarchy')) for (const n of nodes) if (n.parent_id) edges.push({ source: n.parent_id, target: n.id, kind: 'hierarchy', weight: 1, label: null, directed: true });
      if (include.includes('cooccurrence')) {
        for (const cell of cooccurrence(f, mode, 100, false).cells) {
          if (cell.n >= minW) edges.push({ source: cell.code_a, target: cell.code_b, kind: 'cooccurrence', weight: cell.n, label: null, directed: false });
        }
      }
      if (include.includes('relation')) edges.push(...relationNetworkEdges(P, ids));
      return {
        revision: rev(), nodes, edges,
        r_call: rCall('qda_network', { filter: p.filter, include: p.include, min_weight: p.min_weight, mode: p.mode }, { include: ['hierarchy', 'cooccurrence'], min_weight: 1, mode: 'overlap' }),
      };
    },
    'analysis.words': (p) => {
      const f = checkFilter(p.filter);
      const scope = p.scope ?? 'sources';
      if (scope !== 'sources' && scope !== 'codings') fail('E_VALIDATION', 'scope debe ser sources o codings.');
      const sw = p.stopwords ?? 'es';
      if (!['es', 'en', 'none'].includes(sw)) fail('E_VALIDATION', 'stopwords debe ser es, en o none.');
      const minLen = p.min_length ?? 3; const top = p.top ?? 100;
      if (!Number.isInteger(minLen) || minLen < 0 || !Number.isInteger(top) || top < 0) fail('E_VALIDATION', 'min_length y top deben ser enteros no negativos.');
      const stop = new Set([...(sw === 'none' ? [] : STOPWORDS[sw as 'es' | 'en']), ...(p.extra_stopwords ?? []).map((w: string) => String(w).toLocaleLowerCase('es'))]);
      const texts: [string, string][] = [];
      if (scope === 'sources') {
        const hasCodeFilter = !!(f.code_guids || f.users || f.variable || f.case_guids);
        const allowed = hasCodeFilter ? new Set(units(f).map((u) => u.src.guid)) : null;
        for (const s of P.sources.values()) {
          if (f.source_guids && !f.source_guids.includes(s.guid)) continue;
          if (allowed && !allowed.has(s.guid)) continue;
          texts.push([s.guid, s.text]);
        }
      } else {
        const seen = new Set<string>();
        for (const u of units(f)) {
          if (seen.has(u.sel.guid)) continue;
          seen.add(u.sel.guid);
          texts.push([u.src.guid, sliceCodepoints(u.src.text, u.sel.start, u.sel.end, u.src.map)]);
        }
      }
      const count = new Map<string, { n: number; srcs: Set<string> }>();
      let nTokens = 0;
      for (const [sg, t] of texts) for (const w of tokens(t)) {
        if ([...w].length < minLen || stop.has(w) || /^\d+$/.test(w)) continue;
        nTokens++;
        const c = count.get(w) ?? { n: 0, srcs: new Set() };
        c.n++; c.srcs.add(sg); count.set(w, c);
      }
      let words: WordRow[] = [...count].map(([word, c]) => ({ word, n: c.n, n_sources: c.srcs.size }))
        .sort((a, b) => b.n - a.n || a.word.localeCompare(b.word, 'es'));
      if (top > 0) words = words.slice(0, top);
      return {
        revision: rev(), words, n_tokens: nTokens,
        r_call: rCall('qda_words', { filter: p.filter, scope: p.scope, stopwords: p.stopwords, extra_stopwords: p.extra_stopwords, min_length: p.min_length, top: p.top }, { scope: 'sources', stopwords: 'es', min_length: 3, top: 100 }),
      };
    },
    'analysis.export': (p) => {
      str(p, 'path');
      const allowed = ['analysis.frequencies', 'analysis.cooccurrence', 'analysis.matrix', 'analysis.words', 'segments.query'];
      if (p.method === 'analysis.agreement') throw new RpcFailure('E_VALIDATION', 'analysis.agreement llega en la etapa B.');
      if (!allowed.includes(p.method)) fail('E_VALIDATION', `No se puede exportar ${p.method}.`);
      if (p.format !== 'csv' && p.format !== 'xlsx') fail('E_VALIDATION', 'format debe ser csv o xlsx.');
      if (!p.params || typeof p.params !== 'object') fail('E_VALIDATION', 'Falta params.');
      const res: any = P.handle(p.method, p.params);
      const table = flatten(p.method, res, P);
      try {
        fs.mkdirSync(path.dirname(p.path), { recursive: true });
        if (p.format === 'csv') fs.writeFileSync(p.path, '﻿' + [table.header, ...table.rows].map((r) => r.map(csvField).join(',')).join('\r\n') + '\r\n', 'utf8');
        else writeXlsx(p.path, table.header, table.rows);
      } catch (e) { fail('E_VALIDATION', `No se pudo escribir ${p.path}: ${(e as Error).message}`); }
      return { revision: rev(), path: p.path };
    },
  };
  return methods;

  function convert(file: string, format?: string) {
    try { return convertFile(file, (format ?? 'auto') as ImportFormat); } catch (e) {
      if (e instanceof FormatError) throw new RpcFailure(e.code, e.message, e.details);
      if ((e as any).notFound) fail('E_NOT_FOUND', `No existe ${file}.`);
      throw e;
    }
  }
  function table(file: string) {
    try { return readTable(file); } catch (e) {
      if (e instanceof FormatError) throw new RpcFailure(e.code, e.message, e.details);
      if ((e as any).notFound) fail('E_NOT_FOUND', `No existe ${file}.`);
      throw e;
    }
  }
}

/** Resultado de un análisis como tabla plana, con nombres legibles. */
export function flatten(method: string, res: any, P: MockProject): { header: string[]; rows: Cell[][] } {
  const name = (g: string) => (P.codes.get(g) ? P.codePath(P.codes.get(g)!) : g);
  switch (method) {
    case 'analysis.frequencies':
      return { header: ['codigo', 'ruta', 'grupo', 'codificaciones', 'fuentes', 'casos', 'caracteres'], rows: res.rows.map((r: FrequencyRow) => [r.code_name, r.code_path, r.group_label, r.n_codings, r.n_sources, r.n_cases, r.n_codepoints]) };
    case 'analysis.cooccurrence':
      return { header: ['codigo_a', 'codigo_b', 'n', 'jaccard'], rows: res.cells.map((c: CooccurrenceCell) => [name(c.code_a), name(c.code_b), c.n, c.jaccard]) };
    case 'analysis.matrix': {
      const label = new Map(res.columns.map((c: MatrixColumn) => [c.key, c.label]));
      return { header: ['codigo', 'columna', 'codificaciones', 'tramos', 'pct_fila', 'pct_columna'], rows: res.cells.map((c: MatrixCell) => [name(c.code_guid), label.get(c.column_key) as string, c.n_codings, c.n_units, c.pct_row, c.pct_col]) };
    }
    case 'analysis.words':
      return { header: ['palabra', 'n', 'fuentes'], rows: res.words.map((w: WordRow) => [w.word, w.n, w.n_sources]) };
    case 'segments.query':
      return { header: ['fuente', 'codigo', 'ruta', 'inicio', 'fin', 'texto', 'codificador', 'creado'], rows: res.segments.map((s: any) => [s.source_name, s.code_name, s.code_path, s.start, s.end, s.text, s.coder, s.created_at]) };
    default: return { header: [], rows: [] };
  }
}

