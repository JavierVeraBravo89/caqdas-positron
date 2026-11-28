/**
 * Tipos del contrato 0.1 (contract/qda-rpc.openrpc.json).
 *
 * Escritos a mano a partir del contrato. La prueba test/contract.test.ts
 * comprueba que la lista de métodos coincide con el archivo y que las
 * respuestas del servidor simulado validan contra sus esquemas.
 */

export const PROTOCOL_VERSION = '0.1.0';

export type Guid = string;
export type Timestamp = string;
export type Revision = number;
export type Position = number;
export type Color = string;

export interface User { guid: Guid; name: string }

export interface ProjectInfo {
  project_guid: Guid;
  name: string;
  path: string;
  schema_version: number;
  read_only: boolean;
  user: User;
  revision: Revision;
}

export interface Audit {
  created_by?: Guid;
  created_at?: Timestamp;
  modified_by?: Guid;
  modified_at?: Timestamp;
}

export interface SourceSummary {
  guid: Guid;
  name: string;
  n_codepoints: number;
  n_codings: number;
  modified_at: Timestamp;
}

export interface Coding {
  guid: Guid;
  selection_guid: Guid;
  code_guid: Guid;
  origin: 'human' | 'ai';
  created_by: Guid;
  created_at: Timestamp;
}

export interface Selection extends Audit {
  guid: Guid;
  source_guid: Guid;
  start: Position;
  end: Position;
  codings?: Coding[];
}

export interface Source extends Required<Audit> {
  guid: Guid;
  name: string;
  description: string | null;
  text: string;
  sha256: string;
  n_codepoints: number;
  selections: Selection[];
}

export interface Code extends Audit {
  guid: Guid;
  name: string;
  description?: string | null;
  color?: Color | null;
  is_codable: boolean;
  parent_guid: Guid | null;
  position: number;
  status: 'active' | 'candidate';
  n_codings?: number;
  children?: Code[];
}

export interface SegmentRow {
  coding_guid: Guid;
  selection_guid: Guid;
  source_guid: Guid;
  source_name: string;
  code_guid: Guid;
  code_name: string;
  code_path: string;
  start: Position;
  end: Position;
  text: string;
  coder: string;
  origin: 'human' | 'ai';
  created_at: Timestamp;
}

export type NoteTargetType = 'project' | 'source' | 'selection' | 'code' | 'coding' | 'case';
export interface NoteTarget { type: NoteTargetType; guid: Guid }

export interface Note extends Required<Audit> {
  guid: Guid;
  title: string | null;
  text: string;
  targets: NoteTarget[];
}

export interface SearchHit {
  source_guid: Guid;
  source_name: string;
  start: Position;
  end: Position;
  context: string;
}

export interface ImportReport {
  imported: SourceSummary[];
  skipped: { path: string; reason: string }[];
}

export interface Changes {
  sources: Guid[];
  codes: boolean;
  notes: boolean;
  full_reload: boolean;
}

export type CodeFields = Partial<{
  name: string;
  description: string | null;
  color: Color | null;
  is_codable: boolean;
  status: 'active' | 'candidate';
}>;

type R<T> = { revision: Revision } & T;

/** Parámetros y resultado de cada método. */
export interface Methods {
  'project.create': { params: { path: string; name: string; user: string }; result: R<{ project: ProjectInfo }> };
  'project.open': { params: { path: string; user: string }; result: R<{ project: ProjectInfo }> };
  'project.changes': { params: { since: Revision }; result: R<{ changes: Changes }> };
  'source.import': { params: { paths: string[] }; result: R<{ report: ImportReport }> };
  'source.list': { params: Record<string, never>; result: R<{ sources: SourceSummary[] }> };
  'source.get': { params: { guid: Guid }; result: R<{ source: Source }> };
  'code.list': { params: Record<string, never>; result: R<{ codes: Code[] }> };
  'code.create': {
    params: { name: string; parent_guid?: Guid | null; color?: Color; description?: string; guid?: Guid };
    result: R<{ code: Code }>;
  };
  'code.update': { params: { guid: Guid; fields: CodeFields }; result: R<{ code: Code }> };
  'code.move': { params: { guid: Guid; parent_guid: Guid | null; position: number }; result: R<{ codes: Code[] }> };
  'code.merge': { params: { from_guid: Guid; into_guid: Guid }; result: R<{ moved: number }> };
  'code.delete': { params: { guid: Guid }; result: R<{ affected_codings: number }> };
  'coding.add': {
    params: { source_guid: Guid; start: Position; end: Position; code_guid: Guid; guid?: Guid };
    result: R<{ selection: Selection; coding: Coding }>;
  };
  'coding.remove': { params: { guid: Guid }; result: R<{ removed: boolean }> };
  'selection.update': { params: { guid: Guid; start: Position; end: Position }; result: R<{ selection: Selection }> };
  'segments.query': {
    params: { code_guids?: Guid[]; source_guids?: Guid[]; users?: Guid[]; text?: string };
    result: R<{ segments: SegmentRow[] }>;
  };
  'note.list': { params: { target_guid?: Guid }; result: R<{ notes: Note[] }> };
  'note.save': {
    params: { guid?: Guid; title?: string | null; text: string; targets?: NoteTarget[] };
    result: R<{ note: Note }>;
  };
  'note.delete': { params: { guid: Guid }; result: R<{ removed: boolean }> };
  'search.text': {
    params: { query: string; source_guids?: Guid[]; ignore_case?: boolean };
    result: R<{ hits: SearchHit[] }>;
  };
}

export type MethodName = keyof Methods;

export const METHOD_NAMES: readonly MethodName[] = [
  'project.create', 'project.open', 'project.changes',
  'source.import', 'source.list', 'source.get',
  'code.list', 'code.create', 'code.update', 'code.move', 'code.merge', 'code.delete',
  'coding.add', 'coding.remove', 'selection.update',
  'segments.query',
  'note.list', 'note.save', 'note.delete',
  'search.text',
];

/** Métodos con x-writes: true en el contrato. */
export const WRITE_METHODS: ReadonlySet<MethodName> = new Set<MethodName>([
  'project.create', 'source.import',
  'code.create', 'code.update', 'code.move', 'code.merge', 'code.delete',
  'coding.add', 'coding.remove', 'selection.update',
  'note.save', 'note.delete',
]);

export const ERROR_CODES = {
  E_NOT_FOUND: -32001,
  E_INVALID_RANGE: -32002,
  E_VALIDATION: -32003,
  E_CONFLICT: -32004,
  E_READ_ONLY: -32005,
  E_SCHEMA_NEWER: -32006,
  E_NO_PROJECT: -32007,
  E_BUSY: -32008,
  E_INTERNAL: -32009,
} as const;

export type ErrorCode = keyof typeof ERROR_CODES;

export interface ErrorData { code: ErrorCode; message: string; details?: Record<string, unknown> }
