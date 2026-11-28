import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { CoreHandle, CoreStartError, findRscript, rString, runR, startCore } from './core/process';
import { findReferenceDir, loadReference } from './mock/reference';
import { MockServer, startMockServer } from './mock/server';
import { MockProject } from './mock/store';
import { SessionSync } from './positron/sessionSync';
import { QdaClient, QdaError } from './rpc/client';
import { Guid, WRITE_METHODS } from './rpc/types';
import { SCHEME, SourceDocuments, sourceUri } from './views/document';
import { CodesTree, SourcesTree } from './views/trees';

let mock: MockServer | undefined;
let core: CoreHandle | undefined;
let client: QdaClient | undefined;

export function activate(ctx: vscode.ExtensionContext): void {
  const out = vscode.window.createOutputChannel('CAQDAS');
  const sources = new SourcesTree();
  const codes = new CodesTree();
  const docs = new SourceDocuments();
  const sync = new SessionSync();
  let unsubscribe: (() => void) | undefined;
  ctx.subscriptions.push(
    out, sync, docs,
    vscode.window.registerTreeDataProvider('qda.sources', sources),
    vscode.window.registerTreeDataProvider('qda.codes', codes),
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, docs),
    vscode.languages.registerHoverProvider({ scheme: SCHEME }, docs),
    vscode.window.onDidChangeVisibleTextEditors((eds) => eds.filter((e) => e.document.uri.scheme === SCHEME).forEach((e) => docs.decorate(e))),
  );

  const user = () => vscode.workspace.getConfiguration('qda').get<string>('user') || os.userInfo().username;

  const shutdown = async () => {
    unsubscribe?.(); unsubscribe = undefined;
    client = undefined; sources.client = undefined; codes.client = undefined; docs.client = undefined;
    docs.clear();
    sync.code = undefined; sync.hide();
    await mock?.close(); mock = undefined;
    core?.stop(); core = undefined;
    sources.refresh(); codes.refresh();
    await vscode.commands.executeCommand('setContext', 'qda.connected', false);
  };

  const attach = async (c: QdaClient, projectPath: string, syncCode?: string) => {
    const r = await c.call('project.open', { path: projectPath, user: user() });
    client = c;
    sources.client = c; codes.client = c; docs.client = c;
    await docs.loadCodes();
    sync.code = syncCode;
    unsubscribe = c.onRevision((method) => {
      sources.refresh(); codes.refresh();
      void docs.refresh();
      if (WRITE_METHODS.has(method)) {
        void sync.afterWrite().then((o) => out.appendLine(`sincronización de sesión: ${JSON.stringify(o)}`));
      }
    });
    sources.refresh(); codes.refresh();
    await vscode.commands.executeCommand('setContext', 'qda.connected', true);
    out.appendLine(`Proyecto «${r.project.name}» abierto en revisión ${r.revision} (${c.baseUrl}).`);
    vscode.window.showInformationMessage(`Proyecto «${r.project.name}» abierto. Haz clic en una fuente para leerla.`);
    if (syncCode) void sync.afterWrite();
  };

  const guard = (fn: (...a: any[]) => Promise<void>) => async (...a: any[]) => {
    try { await fn(...a); } catch (e) {
      const msg = e instanceof QdaError ? `${e.code}: ${e.message}` : (e as Error).message ?? String(e);
      out.appendLine(msg);
      if (e instanceof CoreStartError && e.stderr) out.appendLine(e.stderr);
      vscode.window.showErrorMessage(msg, 'Ver detalle').then((b) => { if (b) out.show(); });
    }
  };

  const rscript = async (): Promise<string> => {
    const conf = vscode.workspace.getConfiguration('qda').get<string>('rscriptPath') || undefined;
    const found = findRscript(conf, await sync.rBinaryPath());
    if (!found) throw new CoreStartError('No encuentro Rscript. Indica su ruta en el ajuste «qda.rscriptPath».');
    return found;
  };

  /** Abre un archivo .qda con el núcleo R real. */
  const openWithCore = async (file: string) => {
    await shutdown();
    const rs = await rscript();
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'CAQDAS: iniciando el núcleo R…' }, async () => {
      core = await startCore(rs, {
        onExit: (code, stderr) => {
          out.appendLine(`El núcleo R terminó (código ${code}).\n${stderr}`);
          if (client) vscode.window.showWarningMessage('El núcleo R se cerró. Vuelve a abrir el proyecto.');
          void shutdown();
        },
      });
      out.appendLine(`Núcleo caqdas ${core.packageVersion} en ${core.url} (pid ${core.pid}, ${rs}).`);
      const norm = file.replace(/\\/g, '/');
      await attach(new QdaClient({ baseUrl: core.url, token: core.token }), file,
        `if (requireNamespace("caqdas", quietly = TRUE)) caqdas::qda_sync(${rString(norm)})`);
    });
  };

  ctx.subscriptions.push(
    vscode.commands.registerCommand('qda.openProject', guard(async () => {
      const pick = await vscode.window.showOpenDialog({ canSelectFiles: true, filters: { 'Proyecto CAQDAS': ['qda'] }, openLabel: 'Abrir proyecto' });
      if (pick?.length) await openWithCore(pick[0].fsPath);
    })),
    vscode.commands.registerCommand('qda.createExample', guard(async () => {
      const def = vscode.Uri.file(path.join(os.homedir(), 'Documents', 'referencia.qda'));
      const target = await vscode.window.showSaveDialog({ defaultUri: def, filters: { 'Proyecto CAQDAS': ['qda'] }, saveLabel: 'Crear proyecto de ejemplo' });
      if (!target) return;
      const file = target.fsPath;
      const rs = await rscript();
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'CAQDAS: creando el proyecto de ejemplo…' }, async () => {
        await runR(rs, `if (file.exists(${rString(file.replace(/\\/g, '/'))})) file.remove(${rString(file.replace(/\\/g, '/'))}); invisible(caqdas::qda_example(${rString(file.replace(/\\/g, '/'))}, user = ${rString(user())}))`);
      });
      await openWithCore(file);
    })),
    vscode.commands.registerCommand('qda.mock.start', guard(async () => {
      let ref = findReferenceDir(ctx.extensionPath);
      if (!ref) {
        const pick = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: 'Usar como referencia' });
        if (!pick?.length) return;
        ref = pick[0].fsPath;
      }
      await shutdown();
      const project = new MockProject();
      const refDir = ref;
      project.registerOpenable(refDir, (p) => loadReference(p, refDir));
      mock = await startMockServer({ project });
      await attach(new QdaClient({ baseUrl: mock.url, token: mock.token }), refDir);
    })),
    vscode.commands.registerCommand('qda.connect', guard(async () => {
      const url = await vscode.window.showInputBox({ prompt: 'Dirección del núcleo', value: 'http://127.0.0.1:7123' });
      if (!url) return;
      const token = await vscode.window.showInputBox({ prompt: 'Clave (QDA_TOKEN)', password: true });
      if (!token) return;
      const p = await vscode.window.showOpenDialog({ canSelectFiles: true, openLabel: 'Abrir proyecto', filters: { 'Proyecto CAQDAS': ['qda'] } });
      if (!p?.length) return;
      await shutdown();
      await attach(new QdaClient({ baseUrl: url.replace(/\/$/, ''), token }), p[0].fsPath);
    })),
    vscode.commands.registerCommand('qda.disconnect', guard(shutdown)),
    vscode.commands.registerCommand('qda.refresh', guard(async () => { sources.refresh(); codes.refresh(); await docs.refresh(); })),
    vscode.commands.registerCommand('qda.openSource', guard(async (guid: Guid, name: string) => {
      const doc = await vscode.workspace.openTextDocument(sourceUri(guid, name));
      const ed = await vscode.window.showTextDocument(doc, { preview: false });
      await docs.refresh([guid]);
      docs.decorate(ed);
    })),
    vscode.commands.registerCommand('qda.codeSelection', guard(async () => {
      const ed = vscode.window.activeTextEditor;
      if (!client || !ed || ed.document.uri.scheme !== SCHEME) {
        vscode.window.showInformationMessage('Abre una fuente desde el panel «Fuentes» y selecciona un trozo de texto.');
        return;
      }
      const range = docs.selectionToRange(ed);
      if (!range) { vscode.window.showInformationMessage('Selecciona primero el texto que quieres codificar.'); return; }
      const items = docs.codeList().filter((c) => c.is_codable).map((c) => ({ label: c.path, description: `${c.n_codings ?? 0}`, guid: c.guid }));
      const NEW = '$(add) Crear código nuevo…';
      const pick = await vscode.window.showQuickPick([{ label: NEW, description: '', guid: '' }, ...items], { placeHolder: 'Código para el texto seleccionado' });
      if (!pick) return;
      let codeGuid = pick.guid;
      if (pick.label === NEW) {
        const name = await vscode.window.showInputBox({ prompt: 'Nombre del código nuevo' });
        if (!name) return;
        codeGuid = (await client.call('code.create', { name })).code.guid;
      }
      await client.call('coding.add', { source_guid: range.guid, start: range.start, end: range.end, code_guid: codeGuid });
      docs.lastCode = codeGuid;
    })),
    vscode.commands.registerCommand('qda.applyLastCode', guard(async () => {
      const ed = vscode.window.activeTextEditor;
      if (!client || !ed || !docs.lastCode) { await vscode.commands.executeCommand('qda.codeSelection'); return; }
      const range = docs.selectionToRange(ed);
      if (!range) return;
      await client.call('coding.add', { source_guid: range.guid, start: range.start, end: range.end, code_guid: docs.lastCode });
    })),
    vscode.commands.registerCommand('qda.removeCoding', guard(async () => {
      const ed = vscode.window.activeTextEditor;
      if (!client || !ed || ed.document.uri.scheme !== SCHEME) return;
      const here = docs.codingsAtCursor(ed);
      if (!here.length) { vscode.window.showInformationMessage('El cursor no está sobre un tramo codificado.'); return; }
      const pick = here.length === 1 ? here[0] : await vscode.window.showQuickPick(here.map((h) => ({ ...h, label: h.label })), { placeHolder: 'Codificación a quitar' });
      if (!pick) return;
      await client.call('coding.remove', { guid: pick.codingGuid });
    })),
    vscode.commands.registerCommand('qda.syncSession', guard(async () => {
      const r = await sync.manual();
      out.appendLine(`sincronización manual: ${JSON.stringify(r)}`);
    })),
  );
}

export async function deactivate(): Promise<void> {
  await mock?.close();
  core?.stop();
}
