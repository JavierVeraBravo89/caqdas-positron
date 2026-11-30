/**
 * Conversión entre posiciones del contrato y posiciones del editor.
 *
 * El contrato usa puntos de código Unicode (inicio 0, final exclusivo) sobre el
 * texto canónico de la fuente. VS Code y JavaScript usan unidades UTF-16. Ambos
 * coinciden salvo en los caracteres fuera del plano básico (emojis, por
 * ejemplo), que ocupan dos unidades UTF-16 y un solo punto de código.
 *
 * `PositionMap` guarda solo dónde están esos caracteres, así que convertir es
 * una búsqueda binaria: O(log k), con k el número de caracteres astrales.
 */
export class PositionMap {
  /** Índice en puntos de código de cada carácter astral, en orden. */
  private readonly astralCp: number[] = [];
  /** Índice en unidades UTF-16 de cada carácter astral, en orden. */
  private readonly astralU16: number[] = [];
  readonly lengthUtf16: number;
  readonly lengthCodepoints: number;

  constructor(text: string) {
    let cp = 0;
    for (let u = 0; u < text.length; u++, cp++) {
      const c = text.charCodeAt(u);
      if (c >= 0xd800 && c <= 0xdbff && u + 1 < text.length) {
        const d = text.charCodeAt(u + 1);
        if (d >= 0xdc00 && d <= 0xdfff) {
          this.astralCp.push(cp);
          this.astralU16.push(u);
          u++;
        }
      }
    }
    this.lengthUtf16 = text.length;
    this.lengthCodepoints = cp;
  }

  /** Punto de código → unidad UTF-16. Lanza RangeError fuera de [0, largo]. */
  toUtf16(cp: number): number {
    if (!Number.isInteger(cp) || cp < 0 || cp > this.lengthCodepoints) {
      throw new RangeError(`posición ${cp} fuera de [0, ${this.lengthCodepoints}]`);
    }
    return cp + countBelow(this.astralCp, cp);
  }

  /**
   * Unidad UTF-16 → punto de código. Una posición entre las dos mitades de un
   * par sustituto no corresponde a ningún punto de código: `snap` decide si se
   * redondea hacia el inicio ('start', para inicios de tramo) o hacia el final
   * ('end', para finales), de modo que el tramo cubra el carácter completo.
   */
  toCodepoint(u16: number, snap: 'start' | 'end' = 'start'): number {
    if (!Number.isInteger(u16) || u16 < 0 || u16 > this.lengthUtf16) {
      throw new RangeError(`desplazamiento ${u16} fuera de [0, ${this.lengthUtf16}]`);
    }
    const k = countBelow(this.astralU16, u16);
    // Si el carácter astral anterior empieza justo una unidad antes, u16 cae
    // dentro del par.
    if (k > 0 && this.astralU16[k - 1] === u16 - 1) {
      const cpOfPair = this.astralCp[k - 1];
      return snap === 'start' ? cpOfPair : cpOfPair + 1;
    }
    return u16 - k;
  }
}

/** Cuántos elementos de `sorted` son estrictamente menores que `x`. */
function countBelow(sorted: number[], x: number): number {
  let lo = 0;
  let hi = sorted.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Corta `text` usando posiciones en puntos de código. */
export function sliceCodepoints(text: string, start: number, end: number, map = new PositionMap(text)): string {
  return text.slice(map.toUtf16(start), map.toUtf16(end));
}

/** Largo en puntos de código. */
export function codepointLength(text: string): number {
  return new PositionMap(text).lengthCodepoints;
}
