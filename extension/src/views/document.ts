/**
 * Visor de fuentes (primera versión de X4) y codificación de la selección (X5).
 *
 * Cada fuente se abre como documento de solo lectura con esquema `qda:`. Los
 * tramos codificados se pintan con el color de su código; los superpuestos se
 * ven como capas, porque cada código tiene su propia decoración semitransparente.
 */
import * as vscode from 'vscode';
import { PositionMap } from '../positions';
import { QdaClient } from '../rpc/client';
import { Code, Guid, Source } from '../rpc/types';

export const SCHEME = 'qda';

export function sourceUri(guid: Guid, name: string): vscode.Uri {
  return vscode.Uri.from({ scheme: SCHEME, path: `/${name}`, query: guid });
}

interface Loaded { source: Source; map: PositionMap }

export class SourceDocuments implements vscode.TextDocumentContentProvider, vscode.HoverProvider, vscode.Disposable {
  private readonly emitter = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.emitter.event;
  private readonly loaded = new Map<Guid, Loaded>();
  private codes = new Map<Guid, Code & { path: string }>();
  private readonly decorations = new Map<string, vscode.TextEditorDecorationType>();
  client: QdaClient | undefined;
  /** Último código aplicado, para el atajo «aplicar el último código». */
  lastCode: Guid | undefined;

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const l = await this.load(uri.query);
    return l.source.text;
  }

  private async load(guid: Guid, force = false): Promise<Loaded> {
    const cached = this.loaded.get(guid);
    if (cached && !force) return cached;
    if (!this.client) throw new Error('No hay un proyecto abierto.');
    const { source } = await this.client.call('source.get', { guid });
    const l = { source, map: new PositionMap(source.text) };
    this.loaded.set(guid, l);
    return l;
  }

  async loadCodes(): Promise<void> {
    if (!this.client) return;
    const { codes } = await this.client.call('code.list', {});
    const m = new Map<Guid, Code & { path: string }>();
    const walk = (cs: Code[], pre: string) => {
      for (const c of cs) {
        const p = pre ? `${pre} > ${c.name}` : c.name;
        m.set(c.guid, { ...c, path: p });
        walk(c.children ?? [], p);
      }
    };
    walk(codes, '');
    this.codes = m;
  }

  codeList(): (Code & { path: string })[] {
    return [...this.codes.values()];
  }

  /** Vuelve a pedir las fuentes indicadas (o todas) y repinta. */
  async refresh(guids?: Guid[]): Promise<void> {
    await this.loadCodes();
    const targets = guids ?? [...this.loaded.keys()];
    for (const g of targets) {
      if (!this.loaded.has(g)) continue;
      await this.load(g, true);
    }
    for (const ed of vscode.window.visibleTextEditors) {
      if (ed.document.uri.scheme === SCHEME) this.decorate(ed);
    }
  }

  /** Olvida todo (al cerrar o cambiar de proyecto). */
  clear(): void {
    this.loaded.clear();
    this.codes.clear();
    for (const d of this.decorations.values()) d.dispose();
    this.decorations.clear();
  }

  decorate(editor: vscode.TextEditor): void {
    const l = this.loaded.get(editor.document.uri.query);
    if (!l) return;
    const byCode = new Map<string, vscode.DecorationOptions[]>();
    for (const sel of l.source.selections) {
      const range = new vscode.Range(
        editor.document.positionAt(l.map.toUtf16(sel.start)),
        editor.document.positionAt(l.map.toUtf16(sel.end)),
      );
      for (const cd of sel.codings ?? []) {
        const list = byCode.get(cd.code_guid) ?? [];
        list.push({ range });
        byCode.set(cd.code_guid, list);
      }
    }
    for (const [guid, deco] of this.decorations) {
      editor.setDecorations(deco, byCode.get(guid) ?? []);
    }
    for (const [guid, ranges] of byCode) {
      if (!this.decorations.has(guid)) {
        const color = this.codes.get(guid)?.color ?? '#888888';
        const deco = vscode.window.createTextEditorDecorationType({
          backgroundColor: `${color}33`,
          borderColor: color,
          borderStyle: 'none none solid none',
          borderWidth: '2px',
          overviewRulerColor: color,
          overviewRulerLane: vscode.OverviewRulerLane.Right,
        });
        this.decorations.set(guid, deco);
      }
      editor.setDecorations(this.decorations.get(guid)!, ranges);
    }
  }

  provideHover(doc: vscode.TextDocument, pos: vscode.Position): vscode.Hover | undefined {
    const l = this.loaded.get(doc.uri.query);
    if (!l) return undefined;
    const cp = l.map.toCodepoint(doc.offsetAt(pos));
    const names = new Set<string>();
    for (const sel of l.source.selections) {
      if (sel.start <= cp && cp < sel.end) {
        for (const cd of sel.codings ?? []) names.add(this.codes.get(cd.code_guid)?.path ?? cd.code_guid);
      }
    }
    if (!names.size) return undefined;
    return new vscode.Hover([...names].map((n) => `**${n}**`).join('  \n'));
  }

  /** Convierte la selección del editor a posiciones del contrato. */
  selectionToRange(editor: vscode.TextEditor): { guid: Guid; start: number; end: number } | undefined {
    const l = this.loaded.get(editor.document.uri.query);
    if (!l || editor.selection.isEmpty) return undefined;
    const start = l.map.toCodepoint(editor.document.offsetAt(editor.selection.start), 'start');
    const end = l.map.toCodepoint(editor.document.offsetAt(editor.selection.end), 'end');
    return { guid: l.source.guid, start, end };
  }

  /** Codificaciones cuyo tramo contiene la posición del cursor. */
  codingsAtCursor(editor: vscode.TextEditor): { codingGuid: Guid; label: string }[] {
    const l = this.loaded.get(editor.document.uri.query);
    if (!l) return [];
    const cp = l.map.toCodepoint(editor.document.offsetAt(editor.selection.active));
    const out: { codingGuid: Guid; label: string }[] = [];
    for (const sel of l.source.selections) {
      if (sel.start <= cp && cp < sel.end) {
        for (const cd of sel.codings ?? []) {
          const text = l.source.text.slice(l.map.toUtf16(sel.start), l.map.toUtf16(sel.end));
          out.push({ codingGuid: cd.guid, label: `${this.codes.get(cd.code_guid)?.path ?? '?'} · «${text.slice(0, 50)}${text.length > 50 ? '…' : ''}»` });
        }
      }
    }
    return out;
  }

  /** Selecciona y muestra un tramo [start, end) en puntos de código. */
  reveal(editor: vscode.TextEditor, start: number, end: number): void {
    const l = this.loaded.get(editor.document.uri.query);
    if (!l) return;
    const a = editor.document.positionAt(l.map.toUtf16(start));
    const b = editor.document.positionAt(l.map.toUtf16(end));
    editor.selection = new vscode.Selection(a, b);
    editor.revealRange(new vscode.Range(a, b), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }

  /** Tramos ya existentes (con alguna codificación) bajo el cursor. */
  selectionsAtCursor(editor: vscode.TextEditor): { guid: Guid; label: string }[] {
    const l = this.loaded.get(editor.document.uri.query);
    if (!l) return [];
    const cp = l.map.toCodepoint(editor.document.offsetAt(editor.selection.active));
    return l.source.selections.filter((s) => s.start <= cp && cp < s.end).map((s) => {
      const text = l.source.text.slice(l.map.toUtf16(s.start), l.map.toUtf16(s.end));
      return { guid: s.guid, label: `«${text.slice(0, 60)}${text.length > 60 ? '…' : ''}»` };
    });
  }

  /** GUID de la fuente abierta en el editor, si es una fuente. */
  sourceOf(editor: vscode.TextEditor): { guid: Guid; name: string } | undefined {
    const l = this.loaded.get(editor.document.uri.query);
    return l ? { guid: l.source.guid, name: l.source.name } : undefined;
  }

  dispose(): void {
    this.clear();
    this.emitter.dispose();
  }
}
