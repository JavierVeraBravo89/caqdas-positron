/**
 * Mapas conceptuales y relaciones entre códigos (etapa B del contrato 0.2,
 * M1 y M2) en el núcleo simulado. Sigue las mismas reglas que r/R/mapas.R:
 *
 * - graph.save reemplaza el mapa completo; los GUID de vértices y aristas los
 *   pone quien llama y no pueden pertenecer a otro mapa (E_CONFLICT).
 * - Un vértice libre (free) no lleva target_guid; los demás apuntan a un
 *   código, fuente, memo, caso o tramo vigente.
 * - Cambiar una relación actualiza la etiqueta y la dirección de las flechas
 *   que la dibujan; borrarla las deja como flechas simples.
 * - relation.list solo da relaciones cuyos dos códigos están vigentes.
 */
import { randomUUID } from 'node:crypto';
import { CodeRelation, Graph, GraphEdge, GraphSummary, GraphVertex, Guid, Methods, NetworkEdge } from '../rpc/types';
import type { MockProject } from './store';
import { fail, GUID_RE, guid, now, str } from './store';

type B = Pick<Methods, 'graph.list' | 'graph.get' | 'graph.save' | 'graph.delete' | 'relation.list' | 'relation.save' | 'relation.delete'>;

interface GraphRow {
  guid: Guid; name: string; description: string | null; vertices: GraphVertex[]; edges: GraphEdge[]; deleted: boolean;
  created_by: Guid; created_at: string; modified_by: Guid; modified_at: string;
}
interface RelationRow {
  guid: Guid; from_code: Guid; to_code: Guid; type: string; directed: boolean; description: string | null; deleted: boolean;
}

const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const TARGETS = ['code', 'source', 'note', 'case', 'selection', 'free'];
const SHAPES = ['rectangle', 'ellipse', 'note'];

/** Estado de mapas por proyecto (se reinicia al crear o abrir otro). */
const store = new WeakMap<object, { graphs: Map<Guid, GraphRow>; relations: Map<Guid, RelationRow> }>();
function state(P: MockProject) {
  const key = P.info as object;
  let s = store.get(key);
  if (!s) { s = { graphs: new Map(), relations: new Map() }; store.set(key, s); }
  return s;
}

const liveCode = (P: MockProject, g: Guid) => { const c = P.codes.get(g); return !!c && !c.deleted; };

function liveRelations(P: MockProject): RelationRow[] {
  return [...state(P).relations.values()].filter((r) => !r.deleted && liveCode(P, r.from_code) && liveCode(P, r.to_code));
}

/** Si el mapa existe y está vigente (para vincular memos). */
export function graphExists(P: MockProject, g: Guid): boolean {
  const x = state(P).graphs.get(g);
  return !!x && !x.deleted;
}

/** Aristas de tipo relation entre los códigos `ids`, para analysis.network. */
export function relationNetworkEdges(P: MockProject, ids: Set<Guid>): NetworkEdge[] {
  return liveRelations(P).filter((r) => ids.has(r.from_code) && ids.has(r.to_code))
    .map((r) => ({ source: r.from_code, target: r.to_code, kind: 'relation', weight: 1, label: r.type, directed: r.directed }));
}

export function stageBMaps(P: MockProject): { [M in keyof B]: (p: any) => B[M]['result'] } {
  const rev = () => P.revision;
  const graphs = () => state(P).graphs;
  const relations = () => state(P).relations;
  const relOut = (r: RelationRow): CodeRelation => ({
    guid: r.guid, from_code: r.from_code, to_code: r.to_code, type: r.type, directed: r.directed, description: r.description,
    n_graphs: [...graphs().values()].filter((g) => !g.deleted && g.edges.some((e) => e.relation_guid === r.guid)).length,
  });
  const graphOut = (g: GraphRow): Graph => ({
    guid: g.guid, name: g.name, description: g.description,
    vertices: g.vertices.map((v) => ({ ...v })),
    edges: g.edges.map((e) => {
      const r = e.relation_guid ? relations().get(e.relation_guid) : undefined;
      return { ...e, relation_guid: r && !r.deleted ? e.relation_guid : null };
    }),
    created_by: g.created_by, created_at: g.created_at, modified_by: g.modified_by, modified_at: g.modified_at,
  });
  const liveGraph = (g: Guid): GraphRow => {
    const x = graphs().get(g);
    if (!x || x.deleted) fail('E_NOT_FOUND', `No existe el mapa ${g}.`);
    return x!;
  };
  const targetExists = (type: string, g: Guid): boolean => {
    switch (type) {
      case 'code': return liveCode(P, g);
      case 'source': return P.sources.has(g);
      case 'selection': return P.selections.has(g);
      case 'case': { const c = P.cases.get(g); return !!c && !c.deleted; }
      case 'note': return P.liveNotes().some((n) => n.guid === g);
      default: return false;
    }
  };

  return {
    'graph.list': () => ({
      revision: rev(),
      graphs: [...graphs().values()].filter((g) => !g.deleted)
        .sort((a, b) => a.name.localeCompare(b.name, 'es') || a.created_at.localeCompare(b.created_at))
        .map((g): GraphSummary => ({ guid: g.guid, name: g.name, n_vertices: g.vertices.length, modified_at: g.modified_at })),
    }),
    'graph.get': (p) => { guid(p, 'guid'); return { revision: rev(), graph: graphOut(liveGraph(p.guid)) }; },
    'graph.save': (p) => {
      str(p, 'name');
      if (p.guid !== undefined) guid(p, 'guid');
      const old = p.guid ? graphs().get(p.guid) : undefined;
      if (old?.deleted) fail('E_CONFLICT', `El mapa ${p.guid} fue borrado.`);
      if (!Array.isArray(p.vertices) || !Array.isArray(p.edges)) fail('E_VALIDATION', 'vertices y edges deben ser listas.');
      const id = p.guid ?? randomUUID();
      const vertices: GraphVertex[] = p.vertices.map((v: any, i: number) => {
        const at = `vertices[${i}]`;
        if (!v || typeof v !== 'object') fail('E_VALIDATION', `${at} debe ser un objeto.`);
        if (typeof v.guid !== 'string' || !GUID_RE.test(v.guid)) fail('E_VALIDATION', `${at}.guid no es un GUID válido.`);
        if (!TARGETS.includes(v.target_type)) fail('E_VALIDATION', `${at}.target_type inválido.`);
        if (v.target_type === 'free') {
          if (v.target_guid !== null && v.target_guid !== undefined) fail('E_VALIDATION', `${at}: un vértice libre no lleva target_guid.`);
        } else {
          if (typeof v.target_guid !== 'string' || !GUID_RE.test(v.target_guid)) fail('E_VALIDATION', `${at}.target_guid no es un GUID válido.`);
          if (!targetExists(v.target_type, v.target_guid)) fail('E_NOT_FOUND', `${at}: no existe ${v.target_type} ${v.target_guid}.`);
        }
        if (typeof v.label !== 'string') fail('E_VALIDATION', `${at}.label debe ser texto.`);
        if (!Number.isFinite(v.x) || !Number.isFinite(v.y)) fail('E_VALIDATION', `${at}: x e y deben ser números.`);
        if (v.color !== null && v.color !== undefined && !COLOR_RE.test(v.color)) fail('E_VALIDATION', 'El color debe tener la forma #RRGGBB.');
        if (!SHAPES.includes(v.shape ?? 'rectangle')) fail('E_VALIDATION', `${at}.shape inválido.`);
        return {
          guid: v.guid, target_type: v.target_type, target_guid: v.target_type === 'free' ? null : v.target_guid, label: v.label,
          x: v.x, y: v.y, color: v.color ? String(v.color).toLowerCase() : null, shape: v.shape ?? 'rectangle',
        };
      });
      const vids = new Set(vertices.map((v) => v.guid));
      if (vids.size !== vertices.length) fail('E_VALIDATION', 'Hay vértices repetidos.');
      const edges: GraphEdge[] = p.edges.map((e: any, i: number) => {
        const at = `edges[${i}]`;
        if (!e || typeof e !== 'object') fail('E_VALIDATION', `${at} debe ser un objeto.`);
        if (typeof e.guid !== 'string' || !GUID_RE.test(e.guid)) fail('E_VALIDATION', `${at}.guid no es un GUID válido.`);
        if (!vids.has(e.from) || !vids.has(e.to)) fail('E_VALIDATION', `${at}: from y to deben ser vértices de este mapa.`);
        if (e.relation_guid) {
          const r = relations().get(e.relation_guid);
          if (!r || r.deleted) fail('E_NOT_FOUND', `No existe la relación ${e.relation_guid}.`);
        }
        const label = typeof e.label === 'string' && e.label.trim() ? e.label : null;
        return { guid: e.guid, from: e.from, to: e.to, label, directed: e.directed ?? true, relation_guid: e.relation_guid ?? null };
      });
      if (new Set(edges.map((e) => e.guid)).size !== edges.length) fail('E_VALIDATION', 'Hay aristas repetidas.');
      for (const g of graphs().values()) {
        if (g.guid === id) continue;
        const clash = g.vertices.find((v) => vids.has(v.guid)) ?? g.edges.find((e) => edges.some((x) => x.guid === e.guid));
        if (clash) fail('E_CONFLICT', `El elemento ${clash.guid} ya pertenece a otro mapa.`);
      }
      const t = now();
      const row: GraphRow = old
        ? { ...old, name: p.name, description: 'description' in p ? p.description ?? null : old.description, vertices, edges, modified_by: P.user.guid, modified_at: t }
        : { guid: id, name: p.name, description: p.description ?? null, vertices, edges, deleted: false, created_by: P.user.guid, created_at: t, modified_by: P.user.guid, modified_at: t };
      graphs().set(id, row);
      P.bump({});
      return { revision: rev(), graph: graphOut(row) };
    },
    'graph.delete': (p) => {
      guid(p, 'guid');
      const g = liveGraph(p.guid);
      g.deleted = true; g.modified_at = now();
      P.bump({});
      return { revision: rev(), removed: p.guid };
    },
    'relation.list': (p) => {
      if (p.code_guid !== undefined) {
        guid(p, 'code_guid');
        if (!liveCode(P, p.code_guid)) fail('E_NOT_FOUND', `No existe el código ${p.code_guid}.`);
      }
      const name = (g: Guid) => P.codes.get(g)?.name ?? '';
      const rows = liveRelations(P).filter((r) => !p.code_guid || r.from_code === p.code_guid || r.to_code === p.code_guid)
        .sort((a, b) => name(a.from_code).localeCompare(name(b.from_code), 'es') || a.type.localeCompare(b.type, 'es') || name(a.to_code).localeCompare(name(b.to_code), 'es'));
      return { revision: rev(), relations: rows.map(relOut) };
    },
    'relation.save': (p) => {
      guid(p, 'from_code'); guid(p, 'to_code'); str(p, 'type');
      for (const k of ['from_code', 'to_code']) if (!liveCode(P, p[k])) fail('E_NOT_FOUND', `No existe el código ${p[k]}.`);
      if (p.from_code === p.to_code) fail('E_VALIDATION', 'Una relación une dos códigos distintos.');
      if (p.guid !== undefined) guid(p, 'guid');
      const old = p.guid ? relations().get(p.guid) : undefined;
      if (old?.deleted) fail('E_CONFLICT', `La relación ${p.guid} fue borrada.`);
      const type = String(p.type).trim();
      const dup = [...relations().values()].find((r) => !r.deleted && r.guid !== p.guid && r.from_code === p.from_code && r.to_code === p.to_code && r.type === type);
      if (dup) fail('E_CONFLICT', 'Ya existe esa relación entre esos códigos.', { existing_guid: dup.guid });
      const id = p.guid ?? randomUUID();
      const row: RelationRow = {
        guid: id, from_code: p.from_code, to_code: p.to_code, type,
        directed: p.directed ?? old?.directed ?? true,
        description: 'description' in p ? p.description ?? null : old?.description ?? null, deleted: false,
      };
      const same = old && old.from_code === row.from_code && old.to_code === row.to_code && old.type === row.type && old.directed === row.directed && old.description === row.description;
      if (!same) {
        relations().set(id, row);
        if (old) for (const g of graphs().values()) for (const e of g.edges) if (e.relation_guid === id) { e.label = type; e.directed = row.directed; }
        P.bump({});
      }
      return { revision: rev(), relation: relOut(relations().get(id)!) };
    },
    'relation.delete': (p) => {
      guid(p, 'guid');
      const r = relations().get(p.guid);
      if (!r || r.deleted) fail('E_NOT_FOUND', `No existe la relación ${p.guid}.`);
      r!.deleted = true;
      for (const g of graphs().values()) for (const e of g.edges) if (e.relation_guid === p.guid) e.relation_guid = null;
      P.bump({});
      return { revision: rev(), removed: p.guid };
    },
  };
}
