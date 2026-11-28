/**
 * Carga el proyecto sintético de referencia/ en el núcleo simulado.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { MockProject } from './store';

/** CSV mínimo: comas, comillas dobles, primera fila de encabezados. */
export function parseCsv(raw: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let q = false;
  const text = raw.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else q = false;
      } else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f !== '')) rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

/** Busca la carpeta referencia/ del repositorio a partir de este archivo. */
export function findReferenceDir(start = __dirname): string | undefined {
  for (let d = start; ; d = path.dirname(d)) {
    const cand = path.join(d, 'referencia');
    if (fs.existsSync(path.join(cand, 'libro_de_codigos.csv'))) return cand;
    if (path.dirname(d) === d) return undefined;
  }
}

export interface ReferenceLoad {
  sources: number;
  codes: number;
  codings: number;
}

/**
 * Deja `proj` con el proyecto de referencia abierto: fuentes, libro de códigos
 * y las codificaciones de referencia, a nombre del usuario «referencia».
 */
export function loadReference(proj: MockProject, dir: string): ReferenceLoad {
  proj.reset('Proyecto de referencia', path.resolve(dir));
  proj.setUser('referencia');

  const fuentes = parseCsv(fs.readFileSync(path.join(dir, 'fuentes.csv'), 'utf8'));
  for (const f of fuentes) {
    proj.addSource(f.fuente, fs.readFileSync(path.join(dir, 'fuentes', f.fuente), 'utf8'));
  }

  const libro = parseCsv(fs.readFileSync(path.join(dir, 'libro_de_codigos.csv'), 'utf8'));
  // Padres antes que hijos, aunque el CSV venga en otro orden.
  const pending = [...libro];
  while (pending.length) {
    const before = pending.length;
    for (let i = 0; i < pending.length; i++) {
      const r = pending[i];
      const parent = r.padre ? proj.codeByName(r.padre) : null;
      if (r.padre && !parent) continue;
      proj.newCode(r.codigo, parent ? parent.guid : null, r.color || null, r.descripcion || null);
      pending.splice(i--, 1);
    }
    if (pending.length === before) throw new Error(`Padres inexistentes: ${pending.map((r) => r.padre).join(', ')}`);
  }

  const cods = parseCsv(fs.readFileSync(path.join(dir, 'codificacion_de_referencia.csv'), 'utf8'));
  for (const c of cods) {
    const s = proj.sourceByName(c.fuente);
    const code = proj.codeByName(c.codigo);
    if (!s || !code) throw new Error(`Codificación con fuente o código desconocido: ${c.fuente} / ${c.codigo}`);
    proj.handle('coding.add', { source_guid: s.guid, start: Number(c.inicio), end: Number(c.fin), code_guid: code.guid });
  }
  // La carga no cuenta como cambios: la revisión queda donde quedó y el
  // registro de cambios empieza vacío.
  proj.seed('source.list', {});
  return { sources: fuentes.length, codes: libro.length, codings: cods.length };
}
