/**
 * Conversión de formatos para el núcleo simulado. Es una aproximación: el
 * núcleo R usa Pandoc, pdftools y readxl. Aquí basta con que la interfaz se
 * pueda probar sin R con archivos reales de Word, LibreOffice, subtítulos,
 * HTML, CSV y Excel.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { Cell, ImportFormat, VariableType } from '../rpc/types';
import { parseCsvRows } from './csv';

export class FormatError extends Error {
  constructor(readonly code: 'E_UNSUPPORTED_FORMAT' | 'E_EMPTY_IMPORT' | 'E_MISSING_DEPENDENCY', message: string, readonly details?: Record<string, unknown>) {
    super(message);
  }
}

const EXT_FORMAT: Record<string, ImportFormat> = {
  '.txt': 'txt', '.text': 'txt', '.md': 'md', '.markdown': 'md', '.qmd': 'md', '.rmd': 'md',
  '.docx': 'docx', '.odt': 'odt', '.rtf': 'rtf', '.html': 'html', '.htm': 'html',
  '.pdf': 'pdf', '.srt': 'srt', '.vtt': 'vtt',
};

export function detectFormat(file: string, format: ImportFormat = 'auto'): ImportFormat {
  if (format !== 'auto') return format;
  const f = EXT_FORMAT[path.extname(file).toLowerCase()];
  if (!f) throw new FormatError('E_UNSUPPORTED_FORMAT', `No sé importar archivos ${path.extname(file) || 'sin extensión'} como texto.`, { extension: path.extname(file) });
  return f;
}

// ------------------------------------------------------------------ zip

/** Lee las entradas de un .zip (docx, odt, xlsx) sin dependencias. */
export function readZip(buf: Buffer): Map<string, Buffer> {
  const out = new Map<string, Buffer>();
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65_557); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new FormatError('E_UNSUPPORTED_FORMAT', 'El archivo no es un documento válido (no es un zip).');
  const n = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  for (let k = 0; k < n; k++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10);
    const csize = buf.readUInt32LE(p + 20);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const name = buf.subarray(p + 46, p + 46 + nameLen).toString('utf8');
    const lNameLen = buf.readUInt16LE(local + 26);
    const lExtraLen = buf.readUInt16LE(local + 28);
    const data = buf.subarray(local + 30 + lNameLen + lExtraLen, local + 30 + lNameLen + lExtraLen + csize);
    if (method === 0) out.set(name, Buffer.from(data));
    else if (method === 8) out.set(name, inflateRawSync(data));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

// ------------------------------------------------------------------ xml

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (_, e: string) => {
    const l = e.toLowerCase();
    if (l[0] === '#') return String.fromCodePoint(l[1] === 'x' ? parseInt(l.slice(2), 16) : parseInt(l.slice(1), 10));
    return ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' } as Record<string, string>)[l];
  });
}

export function escapeXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export interface XmlNode { name: string; attrs: Record<string, string>; children: XmlNode[]; text: string }

/** Analizador XML mínimo: elementos, atributos y texto. Suficiente para .qdc y hojas de Excel. */
export function parseXml(xml: string): XmlNode {
  const root: XmlNode = { name: '#root', attrs: {}, children: [], text: '' };
  const stack = [root];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) top.text += m[1];
    else if (m[2]) { if (stack.length > 1) stack.pop(); }
    else if (m[3]) {
      const attrs: Record<string, string> = {};
      for (const a of m[4].matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = decodeEntities(a[2] ?? a[3]);
      const node: XmlNode = { name: m[3], attrs, children: [], text: '' };
      top.children.push(node);
      if (!m[5]) stack.push(node);
    } else if (m[6]) top.text += decodeEntities(m[6]);
  }
  return root;
}

const local = (n: string) => n.replace(/^.*:/, '');
export const childrenNamed = (n: XmlNode, name: string) => n.children.filter((c) => local(c.name) === name);
export function allText(n: XmlNode): string { return n.text + n.children.map(allText).join(''); }

// ------------------------------------------------------------- conversión

export interface Converted { text: string; warnings: string[]; format: ImportFormat }

/** Texto canónico de un archivo, en el formato indicado o deducido de la extensión. */
export function convertFile(file: string, format: ImportFormat = 'auto'): Converted {
  const f = detectFormat(file, format);
  if (!fs.existsSync(file)) throw Object.assign(new Error(`No existe ${file}.`), { notFound: true });
  const buf = fs.readFileSync(file);
  const warnings: string[] = [];
  let text: string;
  switch (f) {
    case 'txt': case 'md': text = buf.toString('utf8'); break;
    case 'html': text = htmlToText(buf.toString('utf8')); break;
    case 'srt': case 'vtt': text = subtitlesToText(buf.toString('utf8')); break;
    case 'rtf': text = rtfToText(buf.toString('latin1')); warnings.push('El simulador convierte RTF de forma aproximada; el núcleo R usa Pandoc.'); break;
    case 'docx': text = docxToText(readZip(buf)); break;
    case 'odt': text = odtToText(readZip(buf)); break;
    case 'pdf':
      throw new FormatError('E_MISSING_DEPENDENCY', 'El simulador no lee PDF. Con el núcleo R se usa el paquete pdftools.', { dependency: 'pdftools', install: "install.packages('pdftools')" });
    default: throw new FormatError('E_UNSUPPORTED_FORMAT', `Formato no soportado: ${f}`);
  }
  text = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  if (!text.trim()) throw new FormatError('E_EMPTY_IMPORT', `«${path.basename(file)}» no tiene texto que importar.`);
  return { text, warnings, format: f };
}

function htmlToText(html: string): string {
  const body = html.replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, '');
  return decodeEntities(body
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|blockquote|section|article)>/gi, '\n\n')
    .replace(/<li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, ''))
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

/** SRT y VTT: una línea por intervención, con la marca de tiempo de inicio entre corchetes. */
function subtitlesToText(raw: string): string {
  const blocks = raw.replace(/\r\n?/g, '\n').replace(/^WEBVTT[^\n]*\n/, '').split(/\n{2,}/);
  const lines: string[] = [];
  for (const b of blocks) {
    const ls = b.split('\n').filter((l) => l.trim());
    const ti = ls.findIndex((l) => l.includes('-->'));
    if (ti < 0) continue;
    const t = ls[ti].split('-->')[0].trim().replace(/[,.]\d+$/, '');
    const hms = t.split(':').length === 2 ? `00:${t}` : t;
    const body = ls.slice(ti + 1).join(' ').replace(/<v\s+([^>]+)>/g, '$1: ').replace(/<[^>]+>/g, '').trim();
    if (body) lines.push(`[${hms.padStart(8, '0')}] ${body}`);
  }
  return lines.join('\n') + '\n';
}

function rtfToText(rtf: string): string {
  let s = rtf.replace(/\{\\\*[^{}]*\}/g, '').replace(/\{\\(fonttbl|colortbl|stylesheet|info)[\s\S]*?\}\s*\}/g, '');
  s = s.replace(/\\'([0-9a-f]{2})/gi, (_, h) => Buffer.from([parseInt(h, 16)]).toString('latin1'));
  s = s.replace(/\\u(-?\d+)\??/g, (_, n) => String.fromCharCode((Number(n) + 65536) % 65536));
  s = s.replace(/\\(par|line)\b ?/g, '\n').replace(/\\tab\b ?/g, '\t');
  s = s.replace(/\\[a-z]+-?\d* ?/gi, '').replace(/[{}]/g, '');
  return s.replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function docxToText(zip: Map<string, Buffer>): string {
  const doc = zip.get('word/document.xml');
  if (!doc) throw new FormatError('E_UNSUPPORTED_FORMAT', 'No es un documento de Word (.docx).');
  const xml = doc.toString('utf8');
  const paras: string[] = [];
  for (const p of xml.match(/<w:p[ >][\s\S]*?<\/w:p>|<w:p\/>/g) ?? []) {
    let t = '';
    for (const r of p.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g)) {
      t += r[1] !== undefined ? decodeEntities(r[1]) : r[0].startsWith('<w:tab') ? '\t' : '\n';
    }
    paras.push(t);
  }
  return paras.join('\n\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

function odtToText(zip: Map<string, Buffer>): string {
  const c = zip.get('content.xml');
  if (!c) throw new FormatError('E_UNSUPPORTED_FORMAT', 'No es un documento de LibreOffice (.odt).');
  const xml = c.toString('utf8');
  const paras: string[] = [];
  for (const p of xml.match(/<text:(p|h)[ >][\s\S]*?<\/text:\1>/g) ?? []) {
    paras.push(decodeEntities(p.replace(/<text:tab\/>/g, '\t').replace(/<text:line-break\/>/g, '\n').replace(/<text:s(?: text:c="(\d+)")?\/>/g, (_, n) => ' '.repeat(Number(n ?? 1))).replace(/<[^>]+>/g, '')));
  }
  return paras.join('\n\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
}

// ------------------------------------------------------------- planillas

export interface Sheet { name: string; header: string[]; rows: Cell[][] }

/** Lee un CSV, TSV o Excel (.xlsx) como hojas con encabezado. */
export function readTable(file: string): Sheet[] {
  const ext = path.extname(file).toLowerCase();
  if (!fs.existsSync(file)) throw Object.assign(new Error(`No existe ${file}.`), { notFound: true });
  const buf = fs.readFileSync(file);
  let sheets: { name: string; rows: Cell[][] }[];
  if (ext === '.csv' || ext === '.tsv' || ext === '.txt') {
    const raw = buf.toString('utf8').replace(/^﻿/, '');
    const first = raw.split('\n')[0] ?? '';
    const sep = ext === '.tsv' ? '\t' : (first.split(';').length > first.split(',').length ? ';' : ',');
    sheets = [{ name: path.basename(file, ext), rows: parseCsvRows(raw, sep) }];
  } else if (ext === '.xlsx') {
    sheets = readXlsx(readZip(buf));
  } else if (ext === '.xls' || ext === '.ods') {
    throw new FormatError('E_UNSUPPORTED_FORMAT', `El simulador no lee ${ext}; guárdala como .xlsx o .csv.`, { extension: ext });
  } else {
    throw new FormatError('E_UNSUPPORTED_FORMAT', `No es una planilla: ${ext}`, { extension: ext });
  }
  const out = sheets.map((s) => {
    const [head = [], ...body] = s.rows;
    const header = head.map((h, i) => (h === null || h === '' ? `columna_${i + 1}` : String(h)));
    return { name: s.name, header, rows: body.filter((r) => r.some((c) => c !== null && c !== '')).map((r) => header.map((_, i) => (r[i] === '' ? null : r[i] ?? null))) };
  });
  if (!out.length || !out[0].header.length) throw new FormatError('E_EMPTY_IMPORT', 'La planilla está vacía.');
  return out;
}

function readXlsx(zip: Map<string, Buffer>): { name: string; rows: Cell[][] }[] {
  const wb = zip.get('xl/workbook.xml');
  if (!wb) throw new FormatError('E_UNSUPPORTED_FORMAT', 'No es un libro de Excel (.xlsx).');
  const shared: string[] = [];
  const ss = zip.get('xl/sharedStrings.xml');
  if (ss) for (const si of childrenNamed(childrenNamed(parseXml(ss.toString('utf8')), 'sst')[0], 'si')) shared.push(siText(si));
  const rels = new Map<string, string>();
  const relx = zip.get('xl/_rels/workbook.xml.rels');
  if (relx) for (const m of relx.toString('utf8').matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /Id="([^"]+)"/.exec(m[0])?.[1]; const t = /Target="([^"]+)"/.exec(m[0])?.[1];
    if (id && t) rels.set(id, t.replace(/^\/?xl\//, '').replace(/^\//, ''));
  }
  const out: { name: string; rows: Cell[][] }[] = [];
  let k = 0;
  for (const m of wb.toString('utf8').matchAll(/<sheet\b[^>]*>/g)) {
    k++;
    const name = decodeEntities(/name="([^"]*)"/.exec(m[0])?.[1] ?? `Hoja${k}`);
    const rid = /r:id="([^"]+)"/.exec(m[0])?.[1];
    const target = (rid && rels.get(rid)) || `worksheets/sheet${k}.xml`;
    const x = zip.get(`xl/${target}`);
    if (!x) continue;
    const rows: Cell[][] = [];
    for (const row of x.toString('utf8').matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      const r: Cell[] = [];
      for (const c of row[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = /r="([A-Z]+)\d+"/.exec(c[1])?.[1];
        const col = ref ? [...ref].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1 : r.length;
        const t = /t="([^"]+)"/.exec(c[1])?.[1];
        const v = /<v>([\s\S]*?)<\/v>/.exec(c[2] ?? '')?.[1];
        let val: Cell = null;
        if (t === 's' && v !== undefined) val = shared[Number(v)] ?? '';
        else if (t === 'inlineStr') val = decodeEntities((c[2] ?? '').replace(/<[^>]+>/g, ''));
        else if (t === 'str') val = v === undefined ? null : decodeEntities(v);
        else if (t === 'b') val = v === '1';
        else if (v !== undefined) val = Number(v);
        while (r.length < col) r.push(null);
        r[col] = val;
      }
      rows.push(r);
    }
    out.push({ name, rows });
  }
  return out;
}

function siText(si: XmlNode): string {
  return si.children.map((c) => (local(c.name) === 't' ? c.text : local(c.name) === 'r' ? childrenNamed(c, 't').map((t) => t.text).join('') : '')).join('');
}

/** Tipo probable de una columna. */
export function inferType(values: Cell[]): VariableType {
  const vs = values.filter((v) => v !== null && v !== '');
  if (!vs.length) return 'Text';
  const s = vs.map((v) => String(v).trim());
  if (vs.every((v) => typeof v === 'boolean') || s.every((x) => /^(true|false|verdadero|falso|sí|si|no)$/i.test(x))) return 'Boolean';
  if (s.every((x) => /^-?\d+$/.test(x))) return 'Integer';
  if (s.every((x) => /^-?\d+([.,]\d+)?$/.test(x))) return 'Float';
  if (s.every((x) => /^\d{4}-\d{2}-\d{2}$/.test(x))) return 'Date';
  if (s.every((x) => /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?/.test(x))) return 'DateTime';
  return 'Text';
}

/** Convierte un valor de planilla al tipo de la variable; undefined si no se puede. */
export function coerce(v: Cell, type: VariableType): Cell | undefined {
  if (v === null || v === '') return null;
  const s = String(v).trim();
  switch (type) {
    case 'Text': return s;
    case 'Boolean':
      if (typeof v === 'boolean') return v;
      if (/^(true|verdadero|sí|si|1)$/i.test(s)) return true;
      if (/^(false|falso|no|0)$/i.test(s)) return false;
      return undefined;
    case 'Integer': return /^-?\d+$/.test(s) ? Number(s) : undefined;
    case 'Float': return /^-?\d+([.,]\d+)?$/.test(s) ? Number(s.replace(',', '.')) : undefined;
    case 'Date': return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined;
    case 'DateTime': return /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s) ? s : undefined;
  }
}
