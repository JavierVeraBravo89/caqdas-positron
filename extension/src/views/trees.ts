import * as vscode from 'vscode';
import { QdaClient } from '../rpc/client';
import { Code, SourceSummary } from '../rpc/types';

/** Panel «Fuentes»: lista de source.list. */
export class SourcesTree implements vscode.TreeDataProvider<SourceSummary> {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  client: QdaClient | undefined;

  refresh(): void { this.emitter.fire(); }

  async getChildren(el?: SourceSummary): Promise<SourceSummary[]> {
    if (el || !this.client) return [];
    const r = await this.client.call('source.list', {});
    return r.sources;
  }

  getTreeItem(s: SourceSummary): vscode.TreeItem {
    const it = new vscode.TreeItem(s.name, vscode.TreeItemCollapsibleState.None);
    it.description = `${s.n_codings} codificaciones`;
    it.tooltip = `${s.n_codepoints} caracteres · modificada ${s.modified_at}`;
    it.iconPath = new vscode.ThemeIcon('file-text');
    it.id = s.guid;
    it.command = { command: 'qda.openSource', title: 'Abrir fuente', arguments: [s.guid, s.name] };
    return it;
  }
}

/** Panel «Libro de códigos»: árbol de code.list. */
export class CodesTree implements vscode.TreeDataProvider<Code> {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  client: QdaClient | undefined;

  refresh(): void { this.emitter.fire(); }

  async getChildren(el?: Code): Promise<Code[]> {
    if (el) return el.children ?? [];
    if (!this.client) return [];
    return (await this.client.call('code.list', {})).codes;
  }

  getTreeItem(c: Code): vscode.TreeItem {
    const it = new vscode.TreeItem(
      c.name,
      c.children?.length ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None,
    );
    it.description = String(c.n_codings ?? 0);
    it.tooltip = c.description ?? undefined;
    it.iconPath = new vscode.ThemeIcon('circle-filled', colorFor(c.color));
    it.id = c.guid;
    return it;
  }
}

// Los colores de tema no aceptan hexadecimales; mientras no haya visor propio
// (X4), el árbol aproxima cada color al más cercano de la paleta del terminal.
const PALETTE: [string, [number, number, number]][] = [
  ['terminal.ansiRed', [205, 49, 49]], ['terminal.ansiGreen', [13, 188, 121]],
  ['terminal.ansiYellow', [229, 229, 16]], ['terminal.ansiBlue', [36, 114, 200]],
  ['terminal.ansiMagenta', [188, 63, 188]], ['terminal.ansiCyan', [17, 168, 205]],
  ['terminal.ansiBrightRed', [241, 76, 76]], ['terminal.ansiBrightGreen', [35, 209, 139]],
  ['terminal.ansiBrightYellow', [245, 245, 67]], ['terminal.ansiBrightBlue', [59, 142, 234]],
  ['terminal.ansiBrightMagenta', [214, 112, 214]], ['terminal.ansiBrightCyan', [41, 184, 219]],
];

function colorFor(hex: string | null | undefined): vscode.ThemeColor | undefined {
  if (!hex) return undefined;
  const n = parseInt(hex.slice(1), 16);
  const rgb = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  let best = PALETTE[0][0];
  let bd = Infinity;
  for (const [id, p] of PALETTE) {
    const d = (p[0] - rgb[0]) ** 2 + (p[1] - rgb[1]) ** 2 + (p[2] - rgb[2]) ** 2;
    if (d < bd) { bd = d; best = id; }
  }
  return new vscode.ThemeColor(best);
}
