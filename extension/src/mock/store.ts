/**
 * Núcleo simulado en memoria. Implementa los 20 métodos del contrato 0.1 para
 * que la extensión avance sin el paquete R. No persiste nada.
 *
 * Donde el contrato no dice qué hacer, el simulador sigue las reglas acordadas
 * con el hilo del núcleo, listadas en extension/LEEME.md.
 */
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { PositionMap, sliceCodepoints } from '../positions';
import { Converted, convertFile } from './formats';
import { stageA } from './stageA';
import { graphExists, stageBMaps } from './stageB-mapas';
import { importMedia, MediaRow, mediaSelectionText, stageBMedia } from './stageB-medios';
import {
  CaseTarget, Cell, Changes, Code, CodeFields, Coding, ErrorCode, Guid, MethodName, Methods, Note, NoteTarget,
  IMPORT_FORMATS, ProjectInfo, Region, SearchHit, SegmentRow, Selection, Source, SourceSummary, SyncPoint, TimeSpan, User, VariableType,
} from '../rpc/types';

export class RpcFailure extends Error {
  constructor(readonly code: ErrorCode, message: string, readonly details?: Record<string, unknown>) {
    super(message);
  }
}

export const fail = (code: ErrorCode, message: string, details?: Record<string, unknown>): never => {
  throw new RpcFailure(code, message, details);
};

export const GUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
export const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');

export interface CodeRow {
  guid: Guid; name: string; description: string | null; color: string | null;
  is_codable: boolean; parent_guid: Guid | null; position: number; status: 'active' | 'candidate';
  deleted: boolean; created_by: Guid; created_at: string; modified_by: Guid; modified_at: string;
}
export interface SourceRow {
  guid: Guid; name: string; description: string | null; text: string; sha256: string;
  map: PositionMap; original_format: string; created_by: Guid; created_at: string; modified_by: Guid; modified_at: string;
  /** Etapa B: imagen, audio o video, y puntos de sincronización de su transcripción. */
  media?: MediaRow; sync?: SyncPoint[];
}
export interface SelectionRow {
  guid: Guid; source_guid: Guid; start: number; end: number;
  created_by: Guid; created_at: string; modified_by: Guid; modified_at: string;
  /** Etapa B: región de imagen o intervalo; start y end valen 0. */
  kind?: 'text' | 'region' | 'time'; region?: Region; time?: TimeSpan;
}
export interface CodingRow {
  guid: Guid; selection_guid: Guid; code_guid: Guid; origin: 'human' | 'ai';
  created_by: Guid; created_at: string; deleted: boolean;
}
interface NoteRow {
  guid: Guid; title: string | null; text: string; targets: NoteTarget[]; deleted: boolean;
  created_by: Guid; created_at: string; modified_by: Guid; modified_at: string;
}
export interface CaseRow {
  guid: Guid; name: string; description: string | null; deleted: boolean;
  members: CaseTarget[]; created_at: string; modified_at: string;
}
export interface VariableRow { guid: Guid; name: string; type: VariableType; description: string | null; deleted: boolean }
export interface ValueRow { variable_guid: Guid; target_type: 'case' | 'source'; target_guid: Guid; value: Cell }
interface ChangeEntry { revision: number; sources: Guid[]; codes: boolean; notes: boolean }

/** Texto canónico: sin BOM, saltos LF. */
export function canonicalText(raw: string): string {
  return raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
}

export class MockProject {
  info: ProjectInfo | null = null;
  revision = 0;
  users = new Map<Guid, User>();
  user!: User;
  codes = new Map<Guid, CodeRow>();
  sources = new Map<Guid, SourceRow>();
  selections = new Map<Guid, SelectionRow>();
  codings = new Map<Guid, CodingRow>();
  notes = new Map<Guid, NoteRow>();
  cases = new Map<Guid, CaseRow>();
  variables = new Map<Guid, VariableRow>();
  /** Clave: variable|tipo|guid. */
  values = new Map<string, ValueRow>();
  log: ChangeEntry[] = [];
  /** Métodos que el simulador finge no tener (responden -32601), para probar un núcleo 0.1. */
  readonly disabled = new Set<string>();
  /** Ruta a la que responde project.open, además de cualquier proyecto creado. */
  readonly openable = new Map<string, () => void>();

  /** Registra un proyecto que project.open puede abrir (ej. el de referencia). */
  registerOpenable(p: string, load: (proj: MockProject) => void): void {
    this.openable.set(path.resolve(p), () => load(this));
  }

  // ---------------------------------------------------------------- despacho

  handle<M extends MethodName>(method: M, params: any): Methods[M]['result'] {
    const p = params ?? {};
    if (typeof p !== 'object' || Array.isArray(p)) fail('E_VALIDATION', 'Los parámetros van por nombre.');
    if (method !== 'project.create' && method !== 'project.open' && !this.info) {
      fail('E_NO_PROJECT', 'No hay un proyecto abierto.');
    }
    const fn = (this.methods as any)[method];
    if (!fn) throw new RpcFailure('E_INTERNAL', `Método desconocido: ${method}`, { jsonrpc: -32601 });
    return fn.call(this, p);
  }

  methods: { [M in MethodName]: (p: any) => Methods[M]['result'] } = {
    ...stageA(this),
    ...stageBMaps(this),
    ...stageBMedia(this),
    'project.create': (p) => {
      str(p, 'path'); str(p, 'name'); str(p, 'user');
      this.reset(p.name, path.resolve(p.path));
      this.setUser(p.user);
      this.bump({});
      return { revision: this.revision, project: this.projectInfo() };
    },
    'project.open': (p) => {
      str(p, 'path'); str(p, 'user');
      const key = path.resolve(p.path);
      const load = this.openable.get(key);
      if (!load) fail('E_NOT_FOUND', `No existe el proyecto ${p.path}.`);
      load!();
      this.info!.path = key;
      this.setUser(p.user);
      return { revision: this.revision, project: this.projectInfo() };
    },
    'project.backup': (p) => {
      // El simulador no tiene archivo que copiar: responde la ruta que tendría.
      if (p.path !== undefined) str(p, 'path');
      const base = path.basename(this.info!.path, path.extname(this.info!.path));
      const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
      const out = p.path ?? path.join(path.dirname(this.info!.path), `${base}-respaldos`, `${base}-${stamp}.qda`);
      return { revision: this.revision, path: out, bytes: 0 };
    },
    'project.changes': (p) => {
      int(p, 'since');
      const changes: Changes = { sources: [], codes: false, notes: false, full_reload: false };
      // El registro no se compacta: solo un cliente adelantado (archivo
      // reemplazado) necesita recargar todo.
      if (p.since > this.revision) changes.full_reload = true;
      const srcs = new Set<Guid>();
      for (const e of this.log) {
        if (e.revision <= p.since) continue;
        e.sources.forEach((s) => srcs.add(s));
        changes.codes ||= e.codes;
        changes.notes ||= e.notes;
      }
      changes.sources = [...srcs];
      return { revision: this.revision, changes };
    },
    'source.import': (p) => {
      this.writable();
      if (!Array.isArray(p.paths)) fail('E_VALIDATION', 'paths debe ser una lista.');
      if (p.format !== undefined && !IMPORT_FORMATS.includes(p.format)) fail('E_VALIDATION', `Formato desconocido: ${p.format}`);
      let kase: CaseRow | undefined;
      if (p.case_guid !== undefined) {
        guid(p, 'case_guid');
        kase = this.cases.get(p.case_guid);
        if (!kase || kase.deleted) fail('E_NOT_FOUND', 'Caso inexistente.');
      }
      // Imagen, audio y video (etapa B), solo con format auto.
      const med = (p.format ?? 'auto') === 'auto' ? importMedia(this, p.paths) : { consumed: new Set<string>(), imported: [], skipped: [], warnings: [] };
      if (kase) med.imported.forEach((s) => kase!.members.push({ type: 'source', guid: s.guid }));
      const imported: SourceSummary[] = [...med.imported];
      const skipped: { path: string; reason: string }[] = [...med.skipped];
      const warnings: { path: string; message: string }[] = [...med.warnings];
      for (const f of (p.paths as string[]).filter((x) => !med.consumed.has(x))) {
        let conv: Converted;
        try { conv = convertFile(f, p.format ?? 'auto'); } catch (e) {
          skipped.push({ path: f, reason: (e as any).notFound ? 'No se pudo leer el archivo.' : (e as Error).message });
          continue;
        }
        const name = path.basename(f);
        if ([...this.sources.values()].some((s) => s.name === name)) { skipped.push({ path: f, reason: 'Ya existe una fuente con ese nombre.' }); continue; }
        const s = this.addSource(name, conv.text, conv.format);
        if (kase) kase.members.push({ type: 'source', guid: s.guid });
        conv.warnings.forEach((w) => warnings.push({ path: f, message: w }));
        imported.push(this.sourceSummary(s));
      }
      if (imported.length) this.bump({ sources: imported.map((s) => s.guid) });
      return { revision: this.revision, report: { imported, skipped, ...(warnings.length ? { warnings } : {}) } };
    },
    'source.list': () => ({
      revision: this.revision,
      sources: [...this.sources.values()].map((s) => this.sourceSummary(s)),
    }),
    'source.get': (p) => {
      guid(p, 'guid');
      const s = this.sources.get(p.guid) ?? fail('E_NOT_FOUND', 'Fuente inexistente.');
      return { revision: this.revision, source: this.sourceFull(s) };
    },
    'code.list': () => ({ revision: this.revision, codes: this.codeTree() }),
    'code.create': (p) => {
      this.writable();
      str(p, 'name');
      const parent = this.optParent(p.parent_guid);
      if (p.color !== undefined && !COLOR_RE.test(p.color)) fail('E_VALIDATION', 'Color inválido.');
      if (p.guid !== undefined) {
        guid(p, 'guid');
        const existing = this.codes.get(p.guid);
        // Idempotencia: mismo GUID y mismo nombre devuelve el código existente.
        if (existing && !existing.deleted) {
          if (existing.name === p.name && existing.parent_guid === parent) return { revision: this.revision, code: this.codeOut(existing) };
          fail('E_CONFLICT', 'Ese GUID ya pertenece a otro código.');
        }
      }
      this.checkSiblingName(parent, p.name);
      const row = this.newCode(p.name, parent, p.color ?? null, p.description ?? null, p.guid);
      this.bump({ codes: true });
      return { revision: this.revision, code: this.codeOut(row) };
    },
    'code.update': (p) => {
      this.writable();
      const c = this.liveCode(p.guid);
      const f = (p.fields ?? fail('E_VALIDATION', 'Falta fields.')) as CodeFields;
      const allowed = ['name', 'description', 'color', 'is_codable', 'status'];
      for (const k of Object.keys(f)) if (!allowed.includes(k)) fail('E_VALIDATION', `Campo no editable: ${k}`);
      if (f.name !== undefined) { if (typeof f.name !== 'string' || !f.name.trim()) fail('E_VALIDATION', 'Nombre vacío.'); if (f.name !== c.name) this.checkSiblingName(c.parent_guid, f.name); c.name = f.name; }
      if (f.description !== undefined) c.description = f.description;
      if (f.color !== undefined) { if (f.color !== null && !COLOR_RE.test(f.color)) fail('E_VALIDATION', 'Color inválido.'); c.color = f.color; }
      if (f.is_codable !== undefined) c.is_codable = !!f.is_codable;
      if (f.status !== undefined) { if (f.status !== 'active' && f.status !== 'candidate') fail('E_VALIDATION', 'status inválido.'); c.status = f.status; }
      this.touch(c);
      this.bump({ codes: true });
      return { revision: this.revision, code: this.codeOut(c) };
    },
    'code.move': (p) => {
      this.writable();
      const c = this.liveCode(p.guid);
      const parent = this.optParent(p.parent_guid, true);
      int(p, 'position');
      for (let a: Guid | null = parent; a; a = this.codes.get(a)!.parent_guid) {
        if (a === c.guid) fail('E_CONFLICT', 'Mover ahí crearía un ciclo.');
      }
      if (parent !== c.parent_guid) this.checkSiblingName(parent, c.name);
      const oldParent = c.parent_guid;
      c.parent_guid = parent;
      const sibs = this.children(parent).filter((s) => s.guid !== c.guid);
      sibs.splice(Math.min(p.position, sibs.length), 0, c);
      sibs.forEach((s, i) => { s.position = i; });
      if (oldParent !== parent) this.children(oldParent).forEach((s, i) => { s.position = i; });
      this.touch(c);
      this.bump({ codes: true });
      return { revision: this.revision, codes: this.codeTree() };
    },
    'code.merge': (p) => {
      this.writable();
      const from = this.liveCode(p.from_guid);
      const into = this.liveCode(p.into_guid);
      if (from.guid === into.guid) fail('E_VALIDATION', 'No se puede fusionar un código consigo mismo.');
      // Los hijos del código fusionado pasan a colgar del destino.
      for (const ch of this.children(from.guid)) { ch.parent_guid = into.guid; }
      this.children(into.guid).forEach((s, i) => { s.position = i; });
      let moved = 0;
      const affected = new Set<Guid>();
      for (const cd of this.liveCodings()) {
        if (cd.code_guid !== from.guid) continue;
        const dup = this.liveCodings().some((o) => o.selection_guid === cd.selection_guid && o.code_guid === into.guid);
        // moved cuenta solo las codificaciones reapuntadas, no las duplicadas borradas.
        if (dup) cd.deleted = true; else { cd.code_guid = into.guid; moved++; }
        affected.add(this.selections.get(cd.selection_guid)!.source_guid);
      }
      from.deleted = true;
      this.children(from.parent_guid).forEach((s, i) => { s.position = i; });
      this.bump({ codes: true, sources: [...affected] });
      return { revision: this.revision, moved };
    },
    'code.delete': (p) => {
      this.writable();
      const c = this.liveCode(p.guid);
      // No se borra un código con hijos vigentes; hay que moverlos o fusionarlos antes.
      if (this.children(c.guid).length) fail('E_CONFLICT', 'El código tiene subcódigos.');
      let n = 0;
      const affected = new Set<Guid>();
      for (const cd of this.liveCodings()) {
        if (cd.code_guid === c.guid) { cd.deleted = true; n++; affected.add(this.selections.get(cd.selection_guid)!.source_guid); }
      }
      c.deleted = true;
      this.children(c.parent_guid).forEach((s, i) => { s.position = i; });
      this.bump({ codes: true, sources: [...affected] });
      return { revision: this.revision, affected_codings: n };
    },
    'coding.add': (p) => {
      this.writable();
      guid(p, 'source_guid'); int(p, 'start'); int(p, 'end');
      const s = this.sources.get(p.source_guid) ?? fail('E_NOT_FOUND', 'Fuente inexistente.');
      const c = this.liveCode(p.code_guid);
      if (!c.is_codable) fail('E_VALIDATION', 'El código no admite codificaciones.');
      this.checkRange(s, p.start, p.end);
      if (p.guid !== undefined) {
        guid(p, 'guid');
        const ex = this.codings.get(p.guid);
        if (ex && !ex.deleted) {
          const sel = this.selections.get(ex.selection_guid)!;
          if (ex.code_guid === c.guid && sel.source_guid === s.guid && sel.start === p.start && sel.end === p.end) {
            return { revision: this.revision, selection: this.selectionOut(sel), coding: this.codingOut(ex) };
          }
          fail('E_CONFLICT', 'Ese GUID ya pertenece a otra codificación.');
        }
      }
      let sel = [...this.selections.values()].find((x) => x.source_guid === s.guid && x.start === p.start && x.end === p.end);
      if (sel) {
        const dup = this.liveCodings().find((x) => x.selection_guid === sel!.guid && x.code_guid === c.guid);
        if (dup) fail('E_CONFLICT', 'Ese tramo ya tiene ese código.', { coding_guid: dup.guid });
      } else {
        const t = now();
        sel = { guid: randomUUID(), source_guid: s.guid, start: p.start, end: p.end, created_by: this.user.guid, created_at: t, modified_by: this.user.guid, modified_at: t };
        this.selections.set(sel.guid, sel);
      }
      const cd: CodingRow = { guid: p.guid ?? randomUUID(), selection_guid: sel.guid, code_guid: c.guid, origin: 'human', created_by: this.user.guid, created_at: now(), deleted: false };
      this.codings.set(cd.guid, cd);
      this.bump({ sources: [s.guid], codes: true });
      return { revision: this.revision, selection: this.selectionOut(sel), coding: this.codingOut(cd) };
    },
    'coding.remove': (p) => {
      this.writable();
      guid(p, 'guid');
      const cd = this.codings.get(p.guid);
      if (!cd || cd.deleted) fail('E_NOT_FOUND', 'Codificación inexistente.');
      cd!.deleted = true;
      const sel = this.selections.get(cd!.selection_guid)!;
      const stillUsed = this.liveCodings().some((x) => x.selection_guid === sel.guid)
        || this.liveNotes().some((n) => n.targets.some((t) => t.guid === sel.guid));
      if (!stillUsed) this.selections.delete(sel.guid);
      this.bump({ sources: [sel.source_guid], codes: true });
      return { revision: this.revision, removed: true };
    },
    'selection.update': (p) => {
      this.writable();
      guid(p, 'guid'); int(p, 'start'); int(p, 'end');
      const sel = this.selections.get(p.guid) ?? fail('E_NOT_FOUND', 'Tramo inexistente.');
      if (sel.kind && sel.kind !== 'text') fail('E_VALIDATION', 'Solo se pueden mover los límites de un tramo de texto.');
      this.checkRange(this.sources.get(sel.source_guid)!, p.start, p.end);
      sel.start = p.start; sel.end = p.end;
      this.touch(sel);
      this.bump({ sources: [sel.source_guid] });
      return { revision: this.revision, selection: this.selectionOut(sel) };
    },
    'segments.query': (p) => {
      const filt = (k: string) => (p[k] === undefined ? null : new Set<string>(arr(p, k)));
      const codeF = filt('code_guids'); const srcF = filt('source_guids'); const userF = filt('users');
      const txt = p.text === undefined ? null : String(p.text);
      const rows: SegmentRow[] = [];
      for (const cd of this.liveCodings()) {
        const sel = this.selections.get(cd.selection_guid)!;
        const s = this.sources.get(sel.source_guid)!;
        const c = this.codes.get(cd.code_guid)!;
        if (codeF && !codeF.has(c.guid)) continue;
        if (srcF && !srcF.has(s.guid)) continue;
        if (userF && !userF.has(cd.created_by)) continue;
        const kind = sel.kind ?? 'text';
        const text = kind === 'text' ? sliceCodepoints(s.text, sel.start, sel.end, s.map) : mediaSelectionText(sel, s);
        if (txt !== null && !text.includes(txt)) continue;
        rows.push({
          coding_guid: cd.guid, selection_guid: sel.guid, source_guid: s.guid, source_name: s.name,
          code_guid: c.guid, code_name: c.name, code_path: this.codePath(c), start: sel.start, end: sel.end,
          text, coder: this.users.get(cd.created_by)?.name ?? cd.created_by, origin: cd.origin, created_at: cd.created_at,
          kind, ...(sel.region ? { region: sel.region } : {}), ...(sel.time ? { time: sel.time } : {}), case_guids: this.casesOfSelection(sel),
        });
      }
      rows.sort((a, b) => a.source_name.localeCompare(b.source_name) || a.start - b.start || a.end - b.end);
      return { revision: this.revision, segments: rows };
    },
    'note.list': (p) => {
      if (p.target_guid !== undefined) guid(p, 'target_guid');
      const notes = this.liveNotes().filter((n) => p.target_guid === undefined || n.targets.some((t) => t.guid === p.target_guid));
      return { revision: this.revision, notes: notes.map((n) => this.noteOut(n)) };
    },
    'note.save': (p) => {
      this.writable();
      str(p, 'text', true);
      const targets: NoteTarget[] = p.targets ?? [];
      for (const t of targets) this.checkTarget(t);
      let n = p.guid !== undefined ? (guid(p, 'guid'), this.notes.get(p.guid)) : undefined;
      if (n && n.deleted) fail('E_NOT_FOUND', 'Memo borrado.');
      if (n) {
        n.text = p.text;
        if (p.title !== undefined) n.title = p.title;
        if (p.targets !== undefined) n.targets = targets;
        this.touch(n);
      } else {
        const t = now();
        n = { guid: p.guid ?? randomUUID(), title: p.title ?? null, text: p.text, targets, deleted: false, created_by: this.user.guid, created_at: t, modified_by: this.user.guid, modified_at: t };
        this.notes.set(n.guid, n);
      }
      this.bump({ notes: true });
      return { revision: this.revision, note: this.noteOut(n) };
    },
    'note.delete': (p) => {
      this.writable();
      guid(p, 'guid');
      const n = this.notes.get(p.guid);
      if (!n || n.deleted) fail('E_NOT_FOUND', 'Memo inexistente.');
      n!.deleted = true;
      this.bump({ notes: true });
      return { revision: this.revision, removed: true };
    },
    'search.text': (p) => {
      str(p, 'query');
      const srcF = p.source_guids === undefined ? null : new Set<string>(arr(p, 'source_guids'));
      const ic = !!p.ignore_case;
      const q = ic ? p.query.toLocaleLowerCase() : p.query;
      const hits: SearchHit[] = [];
      for (const s of this.sources.values()) {
        if (srcF && !srcF.has(s.guid)) continue;
        // Con ignore_case se compara en minúsculas; vale mientras
        // pasar a minúsculas no cambie el largo (cierto para el español).
        const hay = ic ? s.text.toLocaleLowerCase() : s.text;
        for (let i = hay.indexOf(q); i !== -1; i = hay.indexOf(q, i + Math.max(q.length, 1))) {
          const start = s.map.toCodepoint(i);
          const end = s.map.toCodepoint(i + q.length, 'end');
          const cs = Math.max(0, start - 40); const ce = Math.min(s.map.lengthCodepoints, end + 40);
          hits.push({ source_guid: s.guid, source_name: s.name, start, end, context: sliceCodepoints(s.text, cs, ce, s.map) });
        }
      }
      return { revision: this.revision, hits };
    },
  };

  // ---------------------------------------------------------------- carga

  /** Vacía el proyecto y lo deja abierto. */
  reset(name: string, p: string): void {
    this.codes.clear(); this.sources.clear(); this.selections.clear(); this.codings.clear(); this.notes.clear();
    this.cases.clear(); this.variables.clear(); this.values.clear();
    this.log = []; this.revision = 0;
    this.info = { project_guid: randomUUID(), name, path: p, schema_version: 1, read_only: false, user: { guid: '', name: '' }, revision: 0 };
  }

  setUser(name: string): void {
    const found = [...this.users.values()].find((u) => u.name === name);
    this.user = found ?? { guid: randomUUID(), name };
    this.users.set(this.user.guid, this.user);
  }

  addSource(name: string, raw: string, originalFormat = 'txt'): SourceRow {
    const text = canonicalText(raw);
    const t = now();
    const s: SourceRow = {
      guid: randomUUID(), name, description: null, text, sha256: createHash('sha256').update(text, 'utf8').digest('hex'),
      map: new PositionMap(text), original_format: originalFormat, created_by: this.user.guid, created_at: t, modified_by: this.user.guid, modified_at: t,
    };
    this.sources.set(s.guid, s);
    return s;
  }

  newCode(name: string, parent: Guid | null, color: string | null, description: string | null, g?: Guid): CodeRow {
    const t = now();
    const row: CodeRow = {
      guid: g ?? randomUUID(), name, description, color, is_codable: true, parent_guid: parent,
      position: this.children(parent).length, status: 'active', deleted: false,
      created_by: this.user.guid, created_at: t, modified_by: this.user.guid, modified_at: t,
    };
    this.codes.set(row.guid, row);
    return row;
  }

  codeByName(name: string): CodeRow | undefined {
    return [...this.codes.values()].find((c) => !c.deleted && c.name === name);
  }
  sourceByName(name: string): SourceRow | undefined {
    return [...this.sources.values()].find((s) => s.name === name);
  }

  setReadOnly(ro: boolean): void { if (this.info) this.info.read_only = ro; }

  // ---------------------------------------------------------------- ayudas

  bump(ch: Partial<ChangeEntry>): void {
    this.revision++;
    this.log.push({ revision: this.revision, sources: ch.sources ?? [], codes: !!ch.codes, notes: !!ch.notes });
    if (this.info) this.info.revision = this.revision;
  }

  writable(): void {
    if (this.info?.read_only) fail('E_READ_ONLY', 'El proyecto está abierto en solo lectura.');
  }

  touch(x: { modified_by: Guid; modified_at: string }): void {
    x.modified_by = this.user.guid; x.modified_at = now();
  }

  projectInfo(): ProjectInfo {
    return { ...this.info!, user: { ...this.user }, revision: this.revision };
  }

  liveCode(g: unknown): CodeRow {
    if (typeof g !== 'string' || !GUID_RE.test(g)) fail('E_VALIDATION', 'GUID inválido.');
    const c = this.codes.get(g as string);
    if (!c || c.deleted) fail('E_NOT_FOUND', 'Código inexistente.');
    return c!;
  }

  optParent(g: unknown, required = false): Guid | null {
    if (g === undefined && !required) return null;
    if (g === null) return null;
    return this.liveCode(g).guid;
  }

  children(parent: Guid | null): CodeRow[] {
    return [...this.codes.values()].filter((c) => !c.deleted && c.parent_guid === parent).sort((a, b) => a.position - b.position);
  }

  checkSiblingName(parent: Guid | null, name: string): void {
    if (this.children(parent).some((c) => c.name === name)) fail('E_CONFLICT', `Ya existe un código «${name}» en ese nivel.`);
  }

  checkRange(s: SourceRow, start: number, end: number): void {
    if (start < 0 || end > s.map.lengthCodepoints || start >= end) {
      fail('E_INVALID_RANGE', `Tramo [${start}, ${end}) fuera de [0, ${s.map.lengthCodepoints}] o vacío.`, { n_codepoints: s.map.lengthCodepoints });
    }
  }

  checkTarget(t: NoteTarget): void {
    if (!t || typeof t !== 'object' || typeof t.guid !== 'string' || !GUID_RE.test(t.guid)) fail('E_VALIDATION', 'Vínculo inválido.');
    const exists: Record<string, () => boolean> = {
      project: () => t.guid === this.info!.project_guid,
      source: () => this.sources.has(t.guid),
      selection: () => this.selections.has(t.guid),
      code: () => !!this.codes.get(t.guid) && !this.codes.get(t.guid)!.deleted,
      coding: () => !!this.codings.get(t.guid) && !this.codings.get(t.guid)!.deleted,
      case: () => !!this.cases.get(t.guid) && !this.cases.get(t.guid)!.deleted,
      graph: () => graphExists(this, t.guid),
    };
    if (!exists[t.type]) fail('E_VALIDATION', `Tipo de vínculo inválido: ${t.type}`);
    if (!exists[t.type]()) fail('E_NOT_FOUND', `No existe ${t.type} ${t.guid}.`);
  }

  liveCodings(): CodingRow[] { return [...this.codings.values()].filter((c) => !c.deleted); }
  liveNotes(): NoteRow[] { return [...this.notes.values()].filter((n) => !n.deleted); }

  codePath(c: CodeRow): string {
    const parts: string[] = [];
    for (let x: CodeRow | undefined = c; x; x = x.parent_guid ? this.codes.get(x.parent_guid) : undefined) parts.unshift(x.name);
    return parts.join(' > ');
  }

  /** Casos vivos que tienen la fuente como miembro. */
  casesOfSource(g: Guid): Guid[] {
    return [...this.cases.values()].filter((c) => !c.deleted && c.members.some((m) => m.type === 'source' && m.guid === g)).map((c) => c.guid);
  }

  /** Casos de un tramo: los de su fuente y los que lo tienen como miembro directo. */
  casesOfSelection(sel: SelectionRow): Guid[] {
    return [...this.cases.values()].filter((c) => !c.deleted && c.members.some((m) => (m.type === 'source' && m.guid === sel.source_guid) || (m.type === 'selection' && m.guid === sel.guid))).map((c) => c.guid);
  }

  codeOut(c: CodeRow, withChildren = false): Code {
    const n = this.liveCodings().filter((x) => x.code_guid === c.guid).length;
    const out: Code = {
      guid: c.guid, name: c.name, description: c.description, color: c.color, is_codable: c.is_codable,
      parent_guid: c.parent_guid, position: c.position, status: c.status, n_codings: n,
      created_by: c.created_by, created_at: c.created_at, modified_by: c.modified_by, modified_at: c.modified_at,
    };
    if (withChildren) out.children = this.children(c.guid).map((ch) => this.codeOut(ch, true));
    return out;
  }

  /** «Árbol» = lista de raíces, cada una con sus hijos en children. */
  codeTree(): Code[] {
    return this.children(null).map((c) => this.codeOut(c, true));
  }

  sourceSummary(s: SourceRow): SourceSummary {
    const n = this.liveCodings().filter((cd) => this.selections.get(cd.selection_guid)!.source_guid === s.guid).length;
    return {
      guid: s.guid, name: s.name, n_codepoints: s.map.lengthCodepoints, n_codings: n, modified_at: s.modified_at,
      kind: s.media?.kind ?? 'text', original_format: s.original_format, case_guids: this.casesOfSource(s.guid),
    };
  }

  selectionOut(sel: SelectionRow): Selection {
    return {
      guid: sel.guid, source_guid: sel.source_guid, start: sel.start, end: sel.end,
      codings: this.liveCodings().filter((c) => c.selection_guid === sel.guid).map((c) => this.codingOut(c)),
      created_by: sel.created_by, created_at: sel.created_at, modified_by: sel.modified_by, modified_at: sel.modified_at,
      ...(sel.kind && sel.kind !== 'text' ? { kind: sel.kind } : {}), ...(sel.region ? { region: sel.region } : {}), ...(sel.time ? { time: sel.time } : {}),
    };
  }

  codingOut(c: CodingRow): Coding {
    return { guid: c.guid, selection_guid: c.selection_guid, code_guid: c.code_guid, origin: c.origin, created_by: c.created_by, created_at: c.created_at };
  }

  sourceFull(s: SourceRow): Source {
    const sels = [...this.selections.values()].filter((x) => x.source_guid === s.guid).sort((a, b) => a.start - b.start || a.end - b.end);
    return {
      guid: s.guid, name: s.name, description: s.description, text: s.text, sha256: s.sha256, n_codepoints: s.map.lengthCodepoints,
      selections: sels.map((x) => this.selectionOut(x)), kind: s.media?.kind ?? 'text', original_format: s.original_format,
      created_by: s.created_by, created_at: s.created_at, modified_by: s.modified_by, modified_at: s.modified_at,
    };
  }

  noteOut(n: NoteRow): Note {
    return { guid: n.guid, title: n.title, text: n.text, targets: n.targets.map((t) => ({ ...t })), created_by: n.created_by, created_at: n.created_at, modified_by: n.modified_by, modified_at: n.modified_at };
  }
}

// -------------------------------------------------------------- validación

export function str(p: any, k: string, allowEmpty = false): void {
  if (typeof p[k] !== 'string' || (!allowEmpty && !p[k].trim())) fail('E_VALIDATION', `Falta ${k} o no es texto.`);
}
export function int(p: any, k: string): void {
  if (!Number.isInteger(p[k]) || p[k] < 0) fail('E_VALIDATION', `${k} debe ser un entero no negativo.`);
}
export function guid(p: any, k: string): void {
  if (typeof p[k] !== 'string' || !GUID_RE.test(p[k])) fail('E_VALIDATION', `${k} no es un GUID válido.`);
}
export function arr(p: any, k: string): string[] {
  if (!Array.isArray(p[k])) fail('E_VALIDATION', `${k} debe ser una lista.`);
  return p[k];
}
