import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { QdaClient } from '../rpc/client';
import { Code, Guid, Note, SourceSummary } from '../rpc/types';

/** Íconos de color exacto para los códigos: un SVG por color, en el almacenamiento de la extensión. */
export class ColorIcons {
  constructor(private readonly dir: vscode.Uri) {}

  uri(hex: string | null | undefined): vscode.Uri | vscode.ThemeIcon {
    if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return new vscode.ThemeIcon('circle-outline');
    const file = path.join(this.dir.fsPath, `${hex.slice(1).toUpperCase()}.svg`);
    if (!fs.existsSync(file)) {
      try {
        fs.mkdirSync(this.dir.fsPath, { recursive: true });
        fs.writeFileSync(file, `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><circle cx="8" cy="8" r="5.5" fill="${hex}" stroke="rgba(0,0,0,.35)"/></svg>`);
      } catch { return new vscode.ThemeIcon('circle-filled'); }
    }
    return vscode.Uri.file(file);
  }
}

/** Panel «Fuentes»: lista de source.list; acepta archivos soltados encima. */
export class SourcesTree implements vscode.TreeDataProvider<SourceSummary>, vscode.TreeDragAndDropController<SourceSummary> {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  readonly dropMimeTypes = ['text/uri-list', 'files'];
  readonly dragMimeTypes: string[] = [];
  client: QdaClient | undefined;
  private caseNames = new Map<Guid, string>();

  constructor(private readonly onDropFiles: (paths: string[]) => Promise<void>) {}

  refresh(): void { this.emitter.fire(); }

  async getChildren(el?: SourceSummary): Promise<SourceSummary[]> {
    if (el || !this.client) return [];
    const r = await this.client.call('source.list', {});
    this.caseNames = new Map(await this.client.call('case.list', {}).then((x) => x.cases.map((c) => [c.guid, c.name] as [Guid, string]), () => []));
    return r.sources;
  }

  getTreeItem(s: SourceSummary): vscode.TreeItem {
    const it = new vscode.TreeItem(s.name, vscode.TreeItemCollapsibleState.None);
    const cases = (s.case_guids ?? []).map((g) => this.caseNames.get(g)).filter(Boolean);
    it.description = `${s.n_codings} cod.${cases.length ? ` · ${cases.join(', ')}` : ''}`;
    it.tooltip = `${s.n_codepoints.toLocaleString('es')} caracteres${s.original_format ? ` · importada de ${s.original_format.toUpperCase()}` : ''}\nModificada ${s.modified_at}${cases.length ? `\nCaso: ${cases.join(', ')}` : ''}`;
    const icon = s.kind === 'image' ? 'file-media' : s.kind === 'audio' ? 'unmute' : s.kind === 'video' ? 'device-camera-video'
      : s.original_format && /^(srt|vtt)$/.test(s.original_format) ? 'comment-discussion' : 'file-text';
    it.iconPath = new vscode.ThemeIcon(icon);
    if (s.kind && s.kind !== 'text') {
      const what = { image: 'Imagen', audio: 'Audio', video: 'Video' }[s.kind];
      it.tooltip = `${what} · ${(s.original_format ?? '').toUpperCase()}${s.n_codepoints ? ` · transcripción de ${s.n_codepoints.toLocaleString('es')} caracteres` : ''}\nModificada ${s.modified_at}${cases.length ? `\nCaso: ${cases.join(', ')}` : ''}`;
    }
    it.id = s.guid;
    it.contextValue = 'source';
    it.command = { command: 'qda.openSource', title: 'Abrir fuente', arguments: [s.guid, s.name, s.kind] };
    return it;
  }

  async handleDrop(_target: SourceSummary | undefined, data: vscode.DataTransfer): Promise<void> {
    const paths: string[] = [];
    const list = data.get('text/uri-list');
    if (list) {
      for (const u of (await list.asString()).split(/\r?\n/)) {
        if (!u.trim() || u.startsWith('#')) continue;
        try { const uri = vscode.Uri.parse(u.trim()); if (uri.scheme === 'file') paths.push(uri.fsPath); } catch { /* ignorar */ }
      }
    }
    data.forEach((item) => { const f = item.asFile(); if (f?.uri?.scheme === 'file' && !paths.includes(f.uri.fsPath)) paths.push(f.uri.fsPath); });
    if (paths.length) await this.onDropFiles(paths);
  }
}

const CODE_MIME = 'application/vnd.code.tree.qda.codes';

/** Panel «Libro de códigos»: árbol de code.list; se reordena arrastrando. */
export class CodesTree implements vscode.TreeDataProvider<Code>, vscode.TreeDragAndDropController<Code> {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  readonly dropMimeTypes = [CODE_MIME];
  readonly dragMimeTypes = [CODE_MIME];
  client: QdaClient | undefined;
  private parents = new Map<Guid, Code | undefined>();
  private rootCount = 0;

  constructor(private readonly icons: ColorIcons) {}

  refresh(): void { this.emitter.fire(); }

  async getChildren(el?: Code): Promise<Code[]> {
    if (el) return el.children ?? [];
    if (!this.client) return [];
    const codes = (await this.client.call('code.list', {})).codes;
    this.parents.clear();
    this.rootCount = codes.length;
    const walk = (cs: Code[], p?: Code) => cs.forEach((c) => { this.parents.set(c.guid, p); walk(c.children ?? [], c); });
    walk(codes);
    return codes;
  }

  getParent(c: Code): Code | undefined { return this.parents.get(c.guid); }

  getTreeItem(c: Code): vscode.TreeItem {
    const it = new vscode.TreeItem(
      c.name,
      c.children?.length ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None,
    );
    it.description = `${c.n_codings ?? 0}${c.is_codable ? '' : ' · agrupador'}${c.status === 'candidate' ? ' · candidato' : ''}`;
    it.tooltip = new vscode.MarkdownString(`**${c.name}**${c.description ? `\n\n${c.description}` : ''}\n\n${c.n_codings ?? 0} codificaciones. Arrástralo sobre otro código para hacerlo subcódigo.`);
    it.iconPath = this.icons.uri(c.color);
    it.id = c.guid;
    it.contextValue = c.children?.length ? 'code.parent' : 'code';
    it.command = { command: 'qda.code.segments', title: 'Ver segmentos', arguments: [c] };
    return it;
  }

  handleDrag(source: readonly Code[], data: vscode.DataTransfer): void {
    data.set(CODE_MIME, new vscode.DataTransferItem(source.map((c) => c.guid)));
  }

  async handleDrop(target: Code | undefined, data: vscode.DataTransfer): Promise<void> {
    const item = data.get(CODE_MIME);
    if (!item || !this.client) return;
    const guids: Guid[] = typeof item.value === 'string' ? JSON.parse(item.value) : item.value;
    for (const g of guids) {
      if (target && g === target.guid) continue;
      const parent = target ? target.guid : null;
      // Al final de la lista de hermanos de destino.
      const sibs = target ? (target.children ?? []) : undefined;
      const position = sibs ? sibs.filter((x) => x.guid !== g).length : Math.max(0, this.rootCount - (this.parents.get(g) === undefined ? 1 : 0));
      try {
        await this.client.call('code.move', { guid: g, parent_guid: parent, position });
      } catch (e) {
        vscode.window.showErrorMessage(`No se pudo mover el código: ${(e as Error).message}`);
      }
    }
  }
}

/** Panel «Memos». */
export class MemosTree implements vscode.TreeDataProvider<Note> {
  private readonly emitter = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.emitter.event;
  client: QdaClient | undefined;

  refresh(): void { this.emitter.fire(); }

  async getChildren(el?: Note): Promise<Note[]> {
    if (el || !this.client) return [];
    const r = await this.client.call('note.list', {});
    return r.notes.sort((a, b) => b.modified_at.localeCompare(a.modified_at));
  }

  getTreeItem(n: Note): vscode.TreeItem {
    const first = n.text.split('\n').find((l) => l.trim()) ?? '';
    const it = new vscode.TreeItem(n.title || first.slice(0, 60) || '(sin título)', vscode.TreeItemCollapsibleState.None);
    const kinds: Record<string, string> = { project: 'proyecto', source: 'fuente', selection: 'tramo', code: 'código', coding: 'codificación', case: 'caso', graph: 'mapa' };
    it.description = n.targets.map((t) => kinds[t.type] ?? t.type).join(', ');
    it.tooltip = n.text.slice(0, 500);
    it.iconPath = new vscode.ThemeIcon('note');
    it.id = n.guid;
    it.contextValue = 'memo';
    it.command = { command: 'qda.memo.open', title: 'Abrir memo', arguments: [n] };
    return it;
  }
}
