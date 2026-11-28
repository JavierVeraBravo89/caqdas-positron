import * as os from 'node:os';
import * as vscode from 'vscode';
import { findReferenceDir, loadReference } from './mock/reference';
import { MockServer, startMockServer } from './mock/server';
import { MockProject } from './mock/store';
import { SessionSync } from './positron/sessionSync';
import { QdaClient, QdaError } from './rpc/client';
import { WRITE_METHODS } from './rpc/types';
import { CodesTree, SourcesTree } from './views/trees';

let mock: MockServer | undefined;
let client: QdaClient | undefined;

export function activate(ctx: vscode.ExtensionContext): void {
  const out = vscode.window.createOutputChannel('CAQDAS');
  const sources = new SourcesTree();
  const codes = new CodesTree();
  const sync = new SessionSync();
  ctx.subscriptions.push(
    out, sync,
    vscode.window.registerTreeDataProvider('qda.sources', sources),
    vscode.window.registerTreeDataProvider('qda.codes', codes),
  );

  const user = () => vscode.workspace.getConfiguration('qda').get<string>('user') || os.userInfo().username;

  const attach = async (c: QdaClient, projectPath: string) => {
    const r = await c.call('project.open', { path: projectPath, user: user() });
    client = c;
    sources.client = c; codes.client = c;
    c.onRevision((method) => {
      sources.refresh(); codes.refresh();
      if (WRITE_METHODS.has(method)) {
        void sync.afterWrite().then((o) => out.appendLine(`sincronización de sesión: ${JSON.stringify(o)}`));
      }
    });
    sources.refresh(); codes.refresh();
    await vscode.commands.executeCommand('setContext', 'qda.connected', true);
    out.appendLine(`Proyecto «${r.project.name}» abierto en revisión ${r.revision} (${c.baseUrl}).`);
    vscode.window.showInformationMessage(`Proyecto «${r.project.name}» abierto.`);
  };

  const guard = (fn: () => Promise<void>) => async () => {
    try { await fn(); } catch (e) {
      const msg = e instanceof QdaError ? `${e.code}: ${e.message}` : String(e);
      out.appendLine(msg);
      vscode.window.showErrorMessage(msg);
    }
  };

  ctx.subscriptions.push(
    vscode.commands.registerCommand('qda.mock.start', guard(async () => {
      let ref = findReferenceDir(ctx.extensionPath);
      if (!ref) {
        const pick = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: 'Usar como referencia' });
        if (!pick?.length) return;
        ref = pick[0].fsPath;
      }
      await mock?.close();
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
      const p = await vscode.window.showOpenDialog({ canSelectFiles: true, canSelectFolders: true, openLabel: 'Abrir proyecto' });
      if (!p?.length) return;
      await attach(new QdaClient({ baseUrl: url.replace(/\/$/, ''), token }), p[0].fsPath);
    })),
    vscode.commands.registerCommand('qda.disconnect', guard(async () => {
      client = undefined; sources.client = undefined; codes.client = undefined;
      await mock?.close(); mock = undefined;
      sources.refresh(); codes.refresh();
      await vscode.commands.executeCommand('setContext', 'qda.connected', false);
    })),
    vscode.commands.registerCommand('qda.refresh', () => { sources.refresh(); codes.refresh(); }),
    vscode.commands.registerCommand('qda.syncSession', guard(async () => {
      const r = await sync.manual();
      out.appendLine(`sincronización manual: ${JSON.stringify(r)}`);
    })),
  );
}

export async function deactivate(): Promise<void> {
  await mock?.close();
}
