/**
 * Carga el proyecto sintético de referencia/ en el núcleo simulado.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseCsvRows } from './csv';
import { MockProject } from './store';

/** CSV mínimo: comas, comillas dobles, primera fila de encabezados. */
export function parseCsv(raw: string): Record<string, string>[] {
  const [head, ...body] = parseCsvRows(raw);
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
export function loadReference(proj: MockProject, dir: string, opts: { cases?: boolean } = {}): ReferenceLoad {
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
  if (opts.cases !== false) addReferenceCases(proj);
  return { sources: fuentes.length, codes: libro.length, codings: cods.length };
}

/**
 * Casos y variables de demostración para la interfaz (solo en el simulador):
 * un caso por entrevista, con Edad y Sexo. No vienen de referencia/, que es
 * de la fase 1 y no tiene casos.
 */
export const REFERENCE_CASES: [string, string, number, string][] = [
  ['P01', 'E01.txt', 64, 'F'], ['P02', 'E02.txt', 58, 'M'], ['P03', 'E03.txt', 71, 'F'], ['P04', 'E04.txt', 49, 'M'],
];

function addReferenceCases(proj: MockProject): void {
  const edad = proj.handle('variable.save', { name: 'Edad', type: 'Integer' }).variable;
  const sexo = proj.handle('variable.save', { name: 'Sexo', type: 'Text' }).variable;
  for (const [name, fuente, e, sx] of REFERENCE_CASES) {
    const s = proj.sourceByName(fuente);
    if (!s) continue;
    const c = proj.handle('case.save', { name }).case;
    proj.handle('case.assign', { case_guid: c.guid, add: [{ type: 'source', guid: s.guid }] });
    proj.handle('variable.setValues', {
      values: [
        { variable_guid: edad.guid, target_type: 'case', target_guid: c.guid, value: e },
        { variable_guid: sexo.guid, target_type: 'case', target_guid: c.guid, value: sx },
      ],
    });
  }
}
