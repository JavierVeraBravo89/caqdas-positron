import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { PositionMap, sliceCodepoints } from '../src/positions';
import { parseCsv } from '../src/mock/reference';
import { canonicalText } from '../src/mock/store';
import { referenceDir } from './helpers';

const ref = referenceDir();
const read = (f: string) => canonicalText(fs.readFileSync(path.join(ref, 'fuentes', f), 'utf8'));

test('los largos de cada fuente coinciden con fuentes.csv', () => {
  for (const r of parseCsv(fs.readFileSync(path.join(ref, 'fuentes.csv'), 'utf8'))) {
    const text = read(r.fuente);
    const m = new PositionMap(text);
    assert.equal(m.lengthCodepoints, Number(r.puntos_de_codigo), `${r.fuente} puntos de código`);
    assert.equal(m.lengthUtf16, Number(r.unidades_utf16), `${r.fuente} UTF-16`);
    assert.equal(Buffer.byteLength(text, 'utf8'), Number(r.bytes_utf8), `${r.fuente} bytes`);
  }
});

test('X01: ida y vuelta en todas las posiciones', () => {
  const text = read('X01-caracteres.txt');
  const m = new PositionMap(text);
  const cps = Array.from(text);
  assert.equal(m.lengthCodepoints, cps.length);
  let u = 0;
  for (let cp = 0; cp <= cps.length; cp++) {
    assert.equal(m.toUtf16(cp), u, `cp ${cp}`);
    assert.equal(m.toCodepoint(u), cp, `u16 ${u}`);
    if (cp < cps.length) u += cps[cp].length;
  }
  assert.ok(m.lengthUtf16 > m.lengthCodepoints, 'X01 debe tener caracteres astrales');
});

test('X01: una posición dentro de un par sustituto se redondea al carácter completo', () => {
  const text = read('X01-caracteres.txt');
  const m = new PositionMap(text);
  const u = text.indexOf('😀');
  const cp = m.toCodepoint(u);
  assert.equal(m.toCodepoint(u + 1, 'start'), cp);
  assert.equal(m.toCodepoint(u + 1, 'end'), cp + 1);
  assert.equal(sliceCodepoints(text, cp, cp + 1), '😀');
});

test('el texto de las 26 codificaciones de referencia coincide', () => {
  const rows = parseCsv(fs.readFileSync(path.join(ref, 'codificacion_de_referencia.csv'), 'utf8'));
  assert.equal(rows.length, 26);
  for (const r of rows) {
    const text = read(r.fuente);
    assert.equal(sliceCodepoints(text, Number(r.inicio), Number(r.fin)), r.texto, `${r.fuente} ${r.inicio}-${r.fin}`);
  }
});

test('fuera de rango lanza RangeError', () => {
  const m = new PositionMap('ab😀');
  assert.equal(m.lengthCodepoints, 3);
  assert.throws(() => m.toUtf16(4), RangeError);
  assert.throws(() => m.toUtf16(-1), RangeError);
  assert.throws(() => m.toCodepoint(5), RangeError);
});

test('100.000 caracteres con emojis: construir y convertir es rápido', () => {
  const text = 'Hola 😀 mundo, café. '.repeat(5000);
  const t0 = performance.now();
  const m = new PositionMap(text);
  for (let i = 0; i < 100_000; i++) m.toCodepoint(m.toUtf16(i % m.lengthCodepoints));
  const ms = performance.now() - t0;
  assert.ok(ms < 500, `tardó ${ms.toFixed(0)} ms`);
});
