/**
 * Multimedia de la etapa B en el núcleo simulado: fuentes de imagen, audio y
 * video, regiones, intervalos y transcripción sincronizada (source.media,
 * coding.addRegion, sync.list, sync.save, y source.import de medios).
 *
 * Sigue las reglas del núcleo R (r/R/multimedia.R): la transcripción es el
 * texto de la fuente; un audio o video se empareja con el archivo del mismo
 * nombre del lote o, si no lo hay, con un .vtt o .srt al lado; cada punto de
 * sincronización abre un trozo de texto que dura hasta el punto siguiente. A
 * diferencia del núcleo, el simulador no copia el medio: lo usa desde donde
 * está, y no convierte formatos.
 */
import { createHash, randomUUID } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { sliceCodepoints } from '../positions';
import { MediaInfo, MediaKind, Methods, Region, SourceSummary, SyncPoint, TimeSpan } from '../rpc/types';
import { convertFile, detectFormat } from './formats';
import type { MockProject, SelectionRow, SourceRow } from './store';
import { fail, guid, now } from './store';

type B = Pick<Methods, 'source.media' | 'coding.addRegion' | 'sync.list' | 'sync.save'>;

export interface MediaRow { kind: Exclude<MediaKind, 'text'>; mime: string; path: string; sha256: string; bytes: number; width?: number; height?: number; duration_ms?: number }

export const MEDIA_TYPES: Record<string, [Exclude<MediaKind, 'text'>, string]> = {
  png: ['image', 'image/png'], jpg: ['image', 'image/jpeg'], jpeg: ['image', 'image/jpeg'], gif: ['image', 'image/gif'],
  webp: ['image', 'image/webp'], bmp: ['image', 'image/bmp'],
  mp3: ['audio', 'audio/mpeg'], wav: ['audio', 'audio/wav'], ogg: ['audio', 'audio/ogg'], oga: ['audio', 'audio/ogg'],
  opus: ['audio', 'audio/ogg'], flac: ['audio', 'audio/flac'], m4a: ['audio', 'audio/mp4'], aac: ['audio', 'audio/aac'], weba: ['audio', 'audio/webm'],
  mp4: ['video', 'video/mp4'], m4v: ['video', 'video/mp4'], webm: ['video', 'video/webm'], ogv: ['video', 'video/ogg'], mov: ['video', 'video/quicktime'],
};

const TRANSCRIPT_EXT = ['srt', 'vtt', 'txt', 'md', 'docx', 'odt', 'rtf', 'html', 'pdf'];

const ext = (f: string) => path.extname(f).slice(1).toLowerCase();
const stem = (f: string) => path.basename(f, path.extname(f)).toLowerCase();
export const mediaKindOf = (f: string): MediaRow['kind'] | undefined => MEDIA_TYPES[ext(f)]?.[0];

/** Ancho y alto de PNG, GIF, BMP, WebP o JPEG; undefined si no se reconoce. */
export function imageSize(b: Buffer): [number, number] | undefined {
  if (b.length < 24) return undefined;
  if (b.readUInt32BE(0) === 0x89504e47) return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.toString('latin1', 0, 3) === 'GIF') return [b.readUInt16LE(6), b.readUInt16LE(8)];
  if (b.toString('latin1', 0, 2) === 'BM') return [Math.abs(b.readInt32LE(18)), Math.abs(b.readInt32LE(22))];
  if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') {
    const c = b.toString('latin1', 12, 16);
    if (c === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
    if (c === 'VP8L') { const v = b.readUInt32LE(21); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1]; }
    if (c === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
    return undefined;
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0xd8 || m === 0x01 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + b.readUInt16BE(i + 2);
    }
  }
  return undefined;
}

/** Duración de un WAV desde su cabecera; el resto de los formatos no se mide en el simulador. */
export function wavDuration(b: Buffer): number | undefined {
  if (b.length < 44 || b.toString('latin1', 0, 4) !== 'RIFF' || b.toString('latin1', 8, 12) !== 'WAVE') return undefined;
  let i = 12; let rate = 0;
  while (i + 8 <= b.length) {
    const id = b.toString('latin1', i, i + 4); const len = b.readUInt32LE(i + 4);
    if (id === 'fmt ') rate = b.readUInt32LE(i + 16);
    if (id === 'data') return rate ? Math.round(Math.min(len, b.length - i - 8) / rate * 1000) : undefined;
    i += 8 + len + (len % 2);
  }
  return undefined;
}

const ms = (t: string) => {
  const p = t.trim().replace(',', '.').split(':').map(Number);
  const [h, m, s] = p.length === 3 ? p : [0, p[0], p[1]];
  return Math.round((h * 3600 + m * 60 + s) * 1000);
};

/** Transcripción de un SRT o VTT: una intervención por párrafo y un punto al inicio de cada una (y al final). */
export function timedTranscript(raw: string): { text: string; points: SyncPoint[] } {
  const re = /^\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})\s*-->\s*((?:\d+:)?\d{1,2}:\d{2}[.,]\d{1,3})/;
  const cues: { s: number; e: number; t: string }[] = [];
  for (const b of raw.replace(/^﻿/, '').replace(/\r\n?/g, '\n').split(/\n[ \t]*\n+/)) {
    const ls = b.split('\n').filter((l) => l.trim());
    if (!ls.length || /^(WEBVTT|NOTE|STYLE|REGION)\b/.test(ls[0])) continue;
    const k = ls.findIndex((l) => re.test(l));
    if (k < 0) continue;
    const m = re.exec(ls[k])!;
    const t = ls.slice(k + 1).map((l) => l.trim()).join(' ')
      .replace(/<v(?:\.[^ >]*)?\s+([^>]+)>/g, '$1: ').replace(/<[^>]*>/g, '').replace(/\{\\[^}]*\}/g, '')
      .replace(/&nbsp;/g, ' ').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&').replace(/[ \t]+/g, ' ').trim();
    if (t) cues.push({ s: ms(m[1]), e: ms(m[2]), t });
  }
  cues.sort((a, b) => a.s - b.s);
  const points: SyncPoint[] = [];
  let pos = 0;
  for (const c of cues) { points.push({ position: pos, ms: c.s }); pos += [...c.t].length + 2; }
  const text = cues.map((c) => c.t).join('\n\n');
  const end = Math.max(0, ...cues.map((c) => c.e));
  if (cues.length && end > points[points.length - 1].ms) points.push({ position: [...text].length, ms: end });
  return { text, points: points.filter((p, i) => i === 0 || p.position !== points[i - 1].position) };
}

/** Tramo [start, end) de la transcripción que cubre el intervalo [s, e). */
export function timeToText(points: SyncPoint[], n: number, s: number, e: number): [number, number] {
  if (!points.length || !n) return [0, 0];
  const pos = [...points.map((p) => p.position), n];
  let lo = -1; let hi = -1;
  points.forEach((p, i) => {
    const end = i + 1 < points.length ? points[i + 1].ms : Infinity;
    if (end > s && p.ms < e && pos[i + 1] > pos[i]) { if (lo < 0) lo = i; hi = i; }
  });
  return lo < 0 ? [0, 0] : [pos[lo], pos[hi + 1]];
}

const fmtMs = (v: number) => {
  const h = Math.floor(v / 3600000); const m = Math.floor(v / 60000) % 60; const s = Math.floor(v / 1000) % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};

/** Texto de la tabla de segmentos para una región o un intervalo (igual que el núcleo R). */
export function mediaSelectionText(sel: SelectionRow, s: SourceRow): string {
  if (sel.kind === 'region') { const r = sel.region!; return `[región ${r.w} × ${r.h} en (${r.x}, ${r.y})]`; }
  const t = sel.time!;
  const label = `[${fmtMs(t.start_ms)} – ${fmtMs(t.end_ms)}]`;
  const [a, b] = timeToText(s.sync ?? [], s.map.lengthCodepoints, t.start_ms, t.end_ms);
  return b > a ? `${label} ${sliceCodepoints(s.text, a, b, s.map).trim()}` : label;
}

/**
 * Importa los medios de un lote. Devuelve las rutas que consumió (medios y sus
 * transcripciones) para que source.import no las trate como texto.
 */
export function importMedia(proj: MockProject, paths: string[]): {
  consumed: Set<string>; imported: SourceSummary[]; skipped: { path: string; reason: string }[]; warnings: { path: string; message: string }[];
} {
  const consumed = new Set<string>(); const imported: SourceSummary[] = [];
  const skipped: { path: string; reason: string }[] = []; const warnings: { path: string; message: string }[] = [];
  for (const f of paths) {
    const kind = mediaKindOf(f);
    if (!kind) continue;
    consumed.add(f);
    if (!fs.existsSync(f)) { skipped.push({ path: f, reason: 'No se pudo leer el archivo.' }); continue; }
    const buf = fs.readFileSync(f);
    const sha = createHash('sha256').update(buf).digest('hex');
    const dup = [...proj.sources.values()].find((s) => s.media?.sha256 === sha);
    if (dup) { skipped.push({ path: f, reason: `ya importada como '${dup.name}'` }); continue; }
    const media: MediaRow = { kind, mime: MEDIA_TYPES[ext(f)][1], path: path.resolve(f), sha256: sha, bytes: buf.length };
    if (kind === 'image') {
      const wh = imageSize(buf);
      if (!wh) { skipped.push({ path: f, reason: 'no se pudo leer la imagen (¿está dañada?)' }); continue; }
      [media.width, media.height] = wh;
    } else {
      const d = ext(f) === 'wav' ? wavDuration(buf) : undefined;
      if (d) media.duration_ms = d;
    }
    let text = ''; let points: SyncPoint[] = [];
    if (kind !== 'image') {
      let partner = paths.find((p) => !consumed.has(p) && !mediaKindOf(p) && stem(p) === stem(f) && TRANSCRIPT_EXT.includes(ext(p)));
      let near = false;
      if (!partner) {
        const dir = path.dirname(f);
        const cands = fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => stem(x) === stem(f) && ['vtt', 'srt'].includes(ext(x))) : [];
        cands.sort((a, b) => ['vtt', 'srt'].indexOf(ext(a)) - ['vtt', 'srt'].indexOf(ext(b)));
        if (cands.length) { partner = path.join(dir, cands[0]); near = true; }
      }
      if (partner) {
        consumed.add(partner);
        try {
          if (['srt', 'vtt'].includes(ext(partner))) ({ text, points } = timedTranscript(fs.readFileSync(partner, 'utf8')));
          else text = convertFile(partner, detectFormat(partner)).text.replace(/\n+$/, '');
          warnings.push({ path: f, message: `Se usó '${path.basename(partner)}' como transcripción${points.length ? `, con ${points.length} puntos de sincronización.` : '; no trae marcas de tiempo, puede agregarlas en el visor.'}${near ? ' (estaba en la misma carpeta y con el mismo nombre)' : ''}` });
        } catch (e) {
          warnings.push({ path: f, message: `No se pudo leer la transcripción '${path.basename(partner)}': ${(e as Error).message}` });
        }
      }
    }
    const s = proj.addSource(path.basename(f), text, ext(f));
    s.media = media;
    s.sync = points;
    imported.push(proj.sourceSummary(s));
  }
  return { consumed, imported, skipped, warnings };
}

const integer = (v: unknown, k: string): number => {
  if (!Number.isInteger(v) || (v as number) < 0) fail('E_VALIDATION', `${k} debe ser un entero no negativo.`);
  return v as number;
};

function mediaOf(proj: MockProject, g: unknown, kinds: MediaRow['kind'][]): SourceRow & { media: MediaRow } {
  const s = proj.sources.get(g as string) ?? fail('E_NOT_FOUND', 'Fuente inexistente.');
  if (!s.media || !kinds.includes(s.media.kind)) fail('E_VALIDATION', `La fuente '${s.name}' no es de ${kinds.map((k) => ({ image: 'imagen', audio: 'audio', video: 'video' })[k]).join(' o ')}.`);
  return s as SourceRow & { media: MediaRow };
}

export function stageBMedia(proj: MockProject): { [M in keyof B]: (p: any) => B[M]['result'] } {
  return {
    'source.media': (p) => {
      guid(p, 'guid');
      const s = mediaOf(proj, p.guid, ['image', 'audio', 'video']);
      if (!fs.existsSync(s.media.path)) fail('E_NOT_FOUND', `No se encuentra el archivo de '${s.name}'.`, { path: s.media.path });
      const m: MediaInfo = { source_guid: s.guid, ...s.media };
      return { revision: proj.revision, media: m };
    },
    'coding.addRegion': (p) => {
      proj.writable();
      guid(p, 'source_guid'); guid(p, 'code_guid');
      if ((p.region === undefined) === (p.time === undefined)) fail('E_VALIDATION', "Indique 'region' (imagen) o 'time' (audio o video), uno de los dos.");
      const s = mediaOf(proj, p.source_guid, p.region ? ['image'] : ['audio', 'video']);
      let region: Region | undefined; let time: TimeSpan | undefined;
      if (p.region) {
        region = { x: integer(p.region.x, 'x'), y: integer(p.region.y, 'y'), w: integer(p.region.w, 'w'), h: integer(p.region.h, 'h') };
        if (!region.w || !region.h) fail('E_INVALID_RANGE', 'La región debe tener ancho y alto mayores que cero.');
        if (s.media.width && (region.x + region.w > s.media.width || region.y + region.h > s.media.height!))
          fail('E_INVALID_RANGE', `La región se sale de la imagen (${s.media.width} × ${s.media.height} píxeles).`);
      } else {
        time = { start_ms: integer(p.time.start_ms, 'start_ms'), end_ms: integer(p.time.end_ms, 'end_ms') };
        if (time.start_ms >= time.end_ms) fail('E_INVALID_RANGE', 'El intervalo debe terminar después de empezar.');
        if (s.media.duration_ms && time.end_ms > s.media.duration_ms) fail('E_INVALID_RANGE', `El intervalo termina después del final del medio (${fmtMs(s.media.duration_ms)}).`);
      }
      const code = proj.liveCode(p.code_guid);
      if (!code.is_codable) fail('E_VALIDATION', `El código '${code.name}' no admite codificaciones.`);
      const same = (x: SelectionRow) => x.source_guid === s.guid && (region
        ? x.kind === 'region' && x.region!.x === region.x && x.region!.y === region.y && x.region!.w === region.w && x.region!.h === region.h
        : x.kind === 'time' && x.time!.start_ms === time!.start_ms && x.time!.end_ms === time!.end_ms);
      let sel = [...proj.selections.values()].find(same);
      if (sel && proj.liveCodings().some((x) => x.selection_guid === sel!.guid && x.code_guid === code.guid && x.created_by === proj.user.guid))
        fail('E_CONFLICT', 'Ese código ya está aplicado a esa selección.');
      const t = now();
      if (!sel) {
        sel = { guid: randomUUID(), source_guid: s.guid, start: 0, end: 0, kind: region ? 'region' : 'time', region, time,
          created_by: proj.user.guid, created_at: t, modified_by: proj.user.guid, modified_at: t };
        proj.selections.set(sel.guid, sel);
      }
      const cd = { guid: p.guid ?? randomUUID(), selection_guid: sel.guid, code_guid: code.guid, origin: 'human' as const, created_by: proj.user.guid, created_at: t, deleted: false };
      proj.codings.set(cd.guid, cd);
      proj.bump({ sources: [s.guid], codes: true });
      return { revision: proj.revision, selection: proj.selectionOut(sel), coding: proj.codingOut(cd) };
    },
    'sync.list': (p) => {
      guid(p, 'source_guid');
      const s = proj.sources.get(p.source_guid) ?? fail('E_NOT_FOUND', 'Fuente inexistente.');
      return { revision: proj.revision, points: [...(s.sync ?? [])] };
    },
    'sync.save': (p) => {
      proj.writable();
      guid(p, 'source_guid');
      const s = mediaOf(proj, p.source_guid, ['audio', 'video']);
      if (!Array.isArray(p.points)) fail('E_VALIDATION', 'points debe ser una lista.');
      const pts: SyncPoint[] = (p.points as any[]).map((x) => ({ position: integer(x?.position, 'position'), ms: integer(x?.ms, 'ms') }))
        .sort((a, b) => a.position - b.position);
      if (pts.some((x) => x.position > s.map.lengthCodepoints)) fail('E_INVALID_RANGE', 'Hay puntos fuera del texto de la transcripción.');
      if (s.media.duration_ms && pts.some((x) => x.ms > s.media.duration_ms!)) fail('E_INVALID_RANGE', 'Hay puntos después del final del medio.');
      if (pts.some((x, i) => i > 0 && x.position === pts[i - 1].position)) fail('E_VALIDATION', 'Dos puntos no pueden estar en la misma posición.');
      if (pts.some((x, i) => i > 0 && x.ms < pts[i - 1].ms)) fail('E_VALIDATION', 'Los tiempos deben avanzar con el texto.');
      s.sync = pts;
      proj.bump({ sources: [s.guid] });
      return { revision: proj.revision, n: pts.length };
    },
  };
}

/** Para el proyecto de referencia del simulador: la imagen y el audio de r/inst/referencia/medios, si están. */
export function loadReferenceMedia(proj: MockProject, dir: string): void {
  if (!fs.existsSync(dir)) return;
  const files = fs.readdirSync(dir).sort().map((f) => path.join(dir, f));
  importMedia(proj, files);
}

