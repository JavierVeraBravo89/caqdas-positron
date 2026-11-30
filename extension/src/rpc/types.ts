/**
 * Tipos del contrato: los 20 métodos de 0.1 y los de la etapa A de 0.2
 * (contract/0.2/qda-rpc.openrpc.json).
 *
 * Escritos a mano a partir del contrato. La prueba test/contract.test.ts
 * comprueba que la lista de métodos coincide con el archivo y que las
 * respuestas del servidor simulado validan contra sus esquemas.
 */

/** Versión más nueva del protocolo que entiende la extensión. */
export const PROTOCOL_VERSION = '0.3.0';
/**
 * Versiones del núcleo con que la extensión trabaja. Con 0.1, las funciones
 * de la etapa A responden -32601 y la interfaz las muestra como «aún no
 * disponible en esta versión del núcleo».
 */
export const SUPPORTED_PROTOCOLS: readonly string[] = ['0.1', '0.2', '0.3'];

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
  kind?: 'text' | 'image' | 'audio' | 'video';
  original_format?: string;
  case_guids?: Guid[];
}

export interface Coding {
  guid: Guid;
  selection_guid: Guid;
  code_guid: Guid;
  origin: 'human' | 'ai';
  created_by: Guid;
  created_at: Timestamp;
}

/** Rectángulo en píxeles de la imagen original, origen arriba a la izquierda. */
export interface Region { x: number; y: number; w: number; h: number }
/** Intervalo del medio en milisegundos, final exclusivo. */
export interface TimeSpan { start_ms: number; end_ms: number }

export interface Selection extends Audit {
  guid: Guid;
  source_guid: Guid;
  start: Position;
  end: Position;
  codings?: Coding[];
  /** Desde la etapa B. Si no es text, start y end valen 0. */
  kind?: 'text' | 'region' | 'time';
  region?: Region;
  time?: TimeSpan;
}

export interface Source extends Required<Audit> {
  guid: Guid;
  name: string;
  description: string | null;
  text: string;
  sha256: string;
  n_codepoints: number;
  selections: Selection[];
  kind?: 'text' | 'image' | 'audio' | 'video';
  original_format?: string;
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
  kind?: 'text' | 'region' | 'time';
  region?: Region;
  time?: TimeSpan;
  case_guids?: Guid[];
}

export type MediaKind = 'text' | 'image' | 'audio' | 'video';

export interface MediaInfo {
  source_guid: Guid;
  kind: MediaKind;
  mime: string;
  /** Ruta absoluta en el disco local, dentro de <proyecto>.qda-media/. */
  path: string;
  sha256: string;
  bytes: number;
  width?: number;
  height?: number;
  duration_ms?: number;
}

export interface SyncPoint { position: Position; ms: number }

export type NoteTargetType = 'project' | 'source' | 'selection' | 'code' | 'coding' | 'case' | 'graph';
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
  warnings?: { path: string; message: string }[];
}

// ------------------------------------------------------------ etapa A (0.2)

export type ImportFormat = 'auto' | 'txt' | 'md' | 'docx' | 'odt' | 'rtf' | 'html' | 'pdf' | 'srt' | 'vtt';
export const IMPORT_FORMATS: readonly ImportFormat[] = ['auto', 'txt', 'md', 'docx', 'odt', 'rtf', 'html', 'pdf', 'srt', 'vtt'];

export interface ImportPreview {
  path: string;
  format: ImportFormat;
  n_codepoints: number;
  text_head: string;
  warnings: string[];
}

export type VariableType = 'Text' | 'Boolean' | 'Integer' | 'Float' | 'Date' | 'DateTime';
export const VARIABLE_TYPES: readonly VariableType[] = ['Text', 'Boolean', 'Integer', 'Float', 'Date', 'DateTime'];
export type Cell = string | number | boolean | null;

export interface TableColumn {
  name: string;
  inferred_type: VariableType;
  n_missing: number;
  n_distinct: number;
  examples: string[];
}

export interface TablePreview {
  path: string;
  sheets: string[];
  sheet: string;
  n_rows: number;
  columns: TableColumn[];
  rows: Cell[][];
}

export interface TableImportSpec {
  path: string;
  sheet?: string;
  id_column: string;
  text_columns: string[];
  variable_columns: { column: string; type: VariableType }[];
  source_naming: 'per_cell' | 'per_row';
}

export interface TableImportReport {
  cases_created: number;
  cases_updated: number;
  sources: SourceSummary[];
  variables: Guid[];
  skipped_rows: { row: number; reason: string }[];
}

export interface Variable {
  guid: Guid;
  name: string;
  type: VariableType;
  description: string | null;
  n_values: number;
  levels?: string[];
}

export interface Case {
  guid: Guid;
  name: string;
  description: string | null;
  source_guids: Guid[];
  n_selections: number;
  values: Record<string, Cell>;
  created_at: Timestamp;
  modified_at: Timestamp;
}

export interface CaseTarget { type: 'source' | 'selection'; guid: Guid }

export interface VariableValue {
  variable_guid: Guid;
  target_type: 'case' | 'source';
  target_guid: Guid;
  value: Cell;
}

export interface AnalysisFilter {
  code_guids?: Guid[];
  include_descendants?: boolean;
  source_guids?: Guid[];
  case_guids?: Guid[];
  users?: Guid[];
  variable?: { variable_guid: Guid; values: Cell[] };
}

export interface CodeRef { code_guid: Guid; code_name: string; code_path: string; color: Color | null }

export interface FrequencyRow {
  code_guid: Guid;
  code_name: string;
  code_path: string;
  group_key: string | null;
  group_label: string | null;
  n_codings: number;
  n_sources: number;
  n_cases: number;
  n_codepoints: number;
}

export interface CooccurrenceCell { code_a: Guid; code_b: Guid; n: number; jaccard: number; selection_pairs?: Guid[][] }
export interface MatrixColumn { key: string; label: string; type: 'source' | 'case' | 'variable_value' | 'user' }
export interface MatrixCell { code_guid: Guid; column_key: string; n_codings: number; n_units: number; pct_row: number; pct_col: number }
export interface NetworkNode { id: string; code_guid: Guid; label: string; color: Color | null; n_codings: number; parent_id: string | null }
export interface NetworkEdge {
  source: string; target: string; kind: 'hierarchy' | 'cooccurrence' | 'relation';
  weight: number; label: string | null; directed: boolean;
}
export interface WordRow { word: string; n: number; n_sources: number }

// etapa B: mapas conceptuales y relaciones entre códigos (M1, M2)
export type GraphVertexType = 'code' | 'source' | 'note' | 'case' | 'selection' | 'free';
export type GraphShape = 'rectangle' | 'ellipse' | 'note';
export interface GraphVertex {
  guid: Guid; target_type: GraphVertexType; target_guid: Guid | null; label: string;
  x: number; y: number; color: Color | null; shape: GraphShape;
}
export interface GraphEdge { guid: Guid; from: Guid; to: Guid; label: string | null; directed: boolean; relation_guid: Guid | null }
export interface GraphSummary { guid: Guid; name: string; n_vertices: number; modified_at: string }
export interface Graph {
  guid: Guid; name: string; description: string | null; vertices: GraphVertex[]; edges: GraphEdge[];
  created_by: Guid; created_at: string; modified_by: Guid; modified_at: string;
}
export interface CodeRelation {
  guid: Guid; from_code: Guid; to_code: Guid; type: string; directed: boolean; description: string | null; n_graphs: number;
}

export type CooccurrenceMode = 'overlap' | 'proximity' | 'same_source' | 'same_case';
export type AnalysisMethod = 'analysis.frequencies' | 'analysis.cooccurrence' | 'analysis.matrix' | 'analysis.words' | 'segments.query' | 'analysis.agreement';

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
  'source.import': { params: { paths: string[]; format?: ImportFormat; case_guid?: Guid }; result: R<{ report: ImportReport }> };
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
  // etapa A
  'source.importPreview': { params: { path: string; format?: ImportFormat }; result: R<{ preview: ImportPreview }> };
  'table.preview': { params: { path: string; sheet?: string }; result: R<{ preview: TablePreview }> };
  'table.import': { params: { spec: TableImportSpec }; result: R<{ report: TableImportReport }> };
  'codebook.importQdc': { params: { path: string }; result: R<{ codes: Code[]; warnings?: string[] }> };
  'codebook.exportQdc': { params: { path: string }; result: R<{ path: string }> };
  'case.list': { params: Record<string, never>; result: R<{ cases: Case[] }> };
  'case.save': { params: { guid?: Guid; name: string; description?: string | null }; result: R<{ case: Case }> };
  'case.delete': { params: { guid: Guid }; result: R<{ removed: Guid }> };
  'case.assign': { params: { case_guid: Guid; add?: CaseTarget[]; remove?: CaseTarget[] }; result: R<{ case: Case }> };
  'variable.list': { params: Record<string, never>; result: R<{ variables: Variable[] }> };
  'variable.save': { params: { guid?: Guid; name: string; type: VariableType; description?: string | null }; result: R<{ variable: Variable }> };
  'variable.delete': { params: { guid: Guid }; result: R<{ removed: Guid }> };
  'variable.setValues': { params: { values: VariableValue[] }; result: R<{ updated: number }> };
  'analysis.frequencies': {
    params: { filter?: AnalysisFilter; group_by?: 'none' | 'source' | 'case' | 'user' | 'variable'; variable_guid?: Guid };
    result: R<{ rows: FrequencyRow[]; r_call?: string }>;
  };
  'analysis.cooccurrence': {
    params: { filter?: AnalysisFilter; mode?: CooccurrenceMode; distance?: number; include_pairs?: boolean };
    result: R<{ codes: CodeRef[]; cells: CooccurrenceCell[]; r_call?: string }>;
  };
  'analysis.matrix': {
    params: { filter?: AnalysisFilter; columns: 'source' | 'case' | 'variable' | 'user'; variable_guid?: Guid };
    result: R<{ rows: CodeRef[]; columns: MatrixColumn[]; cells: MatrixCell[]; r_call?: string }>;
  };
  'analysis.network': {
    params: { filter?: AnalysisFilter; include?: ('hierarchy' | 'cooccurrence' | 'relation')[]; min_weight?: number; mode?: CooccurrenceMode };
    result: R<{ nodes: NetworkNode[]; edges: NetworkEdge[]; r_call?: string }>;
  };
  'analysis.words': {
    params: { filter?: AnalysisFilter; scope?: 'sources' | 'codings'; stopwords?: 'es' | 'en' | 'none'; extra_stopwords?: string[]; min_length?: number; top?: number };
    result: R<{ words: WordRow[]; n_tokens: number; r_call?: string }>;
  };
  'analysis.export': {
    params: { method: AnalysisMethod; params: Record<string, unknown>; path: string; format: 'csv' | 'xlsx' };
    result: R<{ path: string }>;
  };
  // etapa B: mapas conceptuales y relaciones
  'graph.list': { params: Record<string, never>; result: R<{ graphs: GraphSummary[] }> };
  'graph.get': { params: { guid: Guid }; result: R<{ graph: Graph }> };
  'graph.save': {
    params: { guid?: Guid; name: string; description?: string | null; vertices: GraphVertex[]; edges: GraphEdge[] };
    result: R<{ graph: Graph }>;
  };
  'graph.delete': { params: { guid: Guid }; result: R<{ removed: Guid }> };
  'relation.list': { params: { code_guid?: Guid }; result: R<{ relations: CodeRelation[] }> };
  'relation.save': {
    params: { guid?: Guid; from_code: Guid; to_code: Guid; type: string; directed?: boolean; description?: string | null };
    result: R<{ relation: CodeRelation }>;
  };
  'relation.delete': { params: { guid: Guid }; result: R<{ removed: Guid }> };
  // etapa B: multimedia
  'source.media': { params: { guid: Guid }; result: R<{ media: MediaInfo }> };
  'coding.addRegion': {
    params: { source_guid: Guid; code_guid: Guid; region?: Region; time?: TimeSpan; guid?: Guid };
    result: R<{ selection: Selection; coding: Coding }>;
  };
  'sync.list': { params: { source_guid: Guid }; result: R<{ points: SyncPoint[] }> };
  'sync.save': { params: { source_guid: Guid; points: SyncPoint[] }; result: R<{ n: number }> };
  // 0.3: respaldo
  'project.backup': { params: { path?: string }; result: R<{ path: string; bytes: number }> };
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

/** Métodos de la etapa A de 0.2 que la extensión usa. */
export const STAGE_A_METHODS: readonly MethodName[] = [
  'source.importPreview', 'table.preview', 'table.import', 'codebook.importQdc', 'codebook.exportQdc',
  'case.list', 'case.save', 'case.delete', 'case.assign',
  'variable.list', 'variable.save', 'variable.delete', 'variable.setValues',
  'analysis.frequencies', 'analysis.cooccurrence', 'analysis.matrix', 'analysis.network', 'analysis.words', 'analysis.export',
];

/** Métodos de la etapa B de 0.2 para mapas conceptuales y relaciones (M1, M2). */
export const STAGE_B_MAP_METHODS: readonly MethodName[] = [
  'graph.list', 'graph.get', 'graph.save', 'graph.delete', 'relation.list', 'relation.save', 'relation.delete',
];

/** Métodos de la etapa B que usan los visores de imagen, audio y video. */
export const STAGE_B_MEDIA_METHODS: readonly MethodName[] = ['source.media', 'coding.addRegion', 'sync.list', 'sync.save'];

/** Métodos de 0.3. Con un núcleo 0.2 responden -32601. */
export const V03_METHODS: readonly MethodName[] = ['project.backup'];

/** Todos los métodos que conoce la extensión (0.1, etapas A y B, y 0.3). */
export const ALL_METHODS: readonly MethodName[] = [...METHOD_NAMES, ...STAGE_A_METHODS, ...STAGE_B_MAP_METHODS, ...STAGE_B_MEDIA_METHODS, ...V03_METHODS];

/** Métodos con x-writes: true en el contrato. */
export const WRITE_METHODS: ReadonlySet<MethodName> = new Set<MethodName>([
  'project.create', 'source.import',
  'code.create', 'code.update', 'code.move', 'code.merge', 'code.delete',
  'coding.add', 'coding.remove', 'selection.update',
  'note.save', 'note.delete',
  'table.import', 'codebook.importQdc',
  'case.save', 'case.delete', 'case.assign',
  'variable.save', 'variable.delete', 'variable.setValues',
  'graph.save', 'graph.delete', 'relation.save', 'relation.delete',
  'coding.addRegion', 'sync.save',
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
  E_UNSUPPORTED_FORMAT: -32010,
  E_EMPTY_IMPORT: -32011,
  E_MISSING_DEPENDENCY: -32012,
} as const;

/** Código local para un método que el núcleo no implementa (JSON-RPC -32601). */
export const NOT_IMPLEMENTED = 'E_NOT_IMPLEMENTED';

export type ErrorCode = keyof typeof ERROR_CODES;

export interface ErrorData { code: ErrorCode; message: string; details?: Record<string, unknown> }
