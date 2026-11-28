/**
 * Paneles web de la interfaz sin código (U1-U6).
 *
 * Cada panel es una página de media/ que habla con la extensión por mensajes:
 * `rpc` reenvía una llamada del contrato al núcleo (o al simulador) y `host`
 * pide algo que solo la extensión puede hacer (diálogos de archivo, abrir un
 * pasaje, copiar, ejecutar en la consola de R). Así toda la lógica de datos
 * queda en el contrato y la página no sabe si detrás hay R o el simulador.
 *
 * Todo lo que carga la página viene de la propia extensión (media/ y
 * media/vendor/): funciona sin conexión.
 */
import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';
import { QdaClient, QdaError } from '../rpc/client';
import { ALL_METHODS, MethodName } from '../rpc/types';

export type HostHandler = (name: string, args: any, from: vscode.Webview) => Promise<unknown>;

export interface PageOptions {
  title: string;
  /** Archivo de media/ con la lógica de la página. */
  script: string;
  /** Bibliotecas de media/vendor/ que necesita. */
  vendor?: ('cytoscape' | 'vega')[];
  /** Datos iniciales para la página (window.QDA_ARGS). */
  args?: unknown;
  /** Hojas de estilo extra de media/. */
  styles?: string[];
  /** Carpetas del disco que la página puede mostrar (medios del proyecto). */
  resourceRoots?: string[];
}

export class WebviewHub implements vscode.Disposable {
  private readonly views = new Set<vscode.Webview>();
  private readonly panels = new Map<string, vscode.WebviewPanel>();
  client: QdaClient | undefined;

  constructor(private readonly extUri: vscode.Uri, private readonly host: HostHandler) {}

  /** Conecta una página: mensajes de ida y vuelta, y avisos de cambios. */
  attach(webview: vscode.Webview, page: PageOptions): vscode.Disposable {
    const roots = [vscode.Uri.joinPath(this.extUri, 'media'), ...(page.resourceRoots ?? []).map((r) => vscode.Uri.file(r))];
    webview.options = { enableScripts: true, localResourceRoots: roots };
    webview.html = this.html(webview, page);
    this.views.add(webview);
    const sub = webview.onDidReceiveMessage(async (m: any) => {
      if (!m || typeof m.id !== 'number') return;
      try {
        let result: unknown;
        if (m.type === 'rpc') {
          if (!this.client) throw new QdaError('E_NO_PROJECT', 'No hay un proyecto abierto.');
          if (!ALL_METHODS.includes(m.method)) throw new QdaError('E_VALIDATION', `Método no permitido: ${m.method}`);
          result = await this.client.call(m.method as MethodName, m.params ?? {});
        } else if (m.type === 'host') {
          result = await this.host(m.name, m.args ?? {}, webview);
        } else return;
        void webview.postMessage({ type: 'reply', id: m.id, ok: true, result });
      } catch (e) {
        const err = e instanceof QdaError
          ? { code: e.code, message: e.message, details: e.details }
          : { code: 'E_INTERNAL', message: (e as Error)?.message ?? String(e) };
        void webview.postMessage({ type: 'reply', id: m.id, ok: false, error: err });
      }
    });
    return { dispose: () => { sub.dispose(); this.views.delete(webview); } };
  }

  /** Avisa a todas las páginas que el proyecto cambió (o se abrió o cerró). */
  broadcast(msg: { type: 'revision'; method?: string } | { type: 'context' }): void {
    for (const w of this.views) void w.postMessage(msg);
  }

  /** Abre (o trae al frente) un panel en el área de edición. Una instancia por clave. */
  open(key: string, page: PageOptions, column = vscode.ViewColumn.Active): vscode.WebviewPanel {
    const old = this.panels.get(key);
    if (old) {
      old.reveal(column);
      if (page.args !== undefined) void old.webview.postMessage({ type: 'args', args: page.args });
      return old;
    }
    const panel = vscode.window.createWebviewPanel(`qda.${key.split(':')[0]}`, page.title, column, { enableScripts: true, retainContextWhenHidden: true });
    panel.iconPath = vscode.Uri.joinPath(this.extUri, 'media', 'icono.svg');
    const d = this.attach(panel.webview, page);
    this.panels.set(key, panel);
    panel.onDidDispose(() => { d.dispose(); this.panels.delete(key); });
    return panel;
  }

  closeAll(): void {
    for (const p of [...this.panels.values()]) p.dispose();
  }

  private html(webview: vscode.Webview, page: PageOptions): string {
    const nonce = randomBytes(16).toString('base64');
    const uri = (...p: string[]) => webview.asWebviewUri(vscode.Uri.joinPath(this.extUri, 'media', ...p)).toString();
    const vendor: string[] = [];
    if (page.vendor?.includes('cytoscape')) vendor.push(uri('vendor', 'cytoscape.min.js'));
    if (page.vendor?.includes('vega')) vendor.push(uri('vendor', 'vega.min.js'), uri('vendor', 'vega-lite.min.js'), uri('vendor', 'vega-embed.min.js'));
    // Vega compila sus expresiones con new Function: solo las páginas con
    // gráficos permiten 'unsafe-eval'. Nada se carga de fuera de la extensión.
    const evalSrc = page.vendor?.includes('vega') ? " 'unsafe-eval'" : '';
    const csp = [
      "default-src 'none'",
      `img-src ${webview.cspSource} data: blob:`,
      `media-src ${webview.cspSource} blob:`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `font-src ${webview.cspSource}`,
      `script-src 'nonce-${nonce}'${evalSrc}`,
    ].join('; ');
    const args = JSON.stringify(page.args ?? null).replace(/</g, '\\u003c');
    return `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy" content="${csp}">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${page.title.replace(/</g, '&lt;')}</title>
<link rel="stylesheet" href="${uri('comun.css')}">
${(page.styles ?? []).map((s) => `<link rel="stylesheet" href="${uri(s)}">`).join('\n')}
</head>
<body>
<div id="app"></div>
<script nonce="${nonce}">window.QDA_ARGS = ${args};</script>
${vendor.map((v) => `<script nonce="${nonce}" src="${v}"></script>`).join('\n')}
<script nonce="${nonce}" src="${uri('comun.js')}"></script>
<script nonce="${nonce}" src="${uri(page.script)}"></script>
</body>
</html>`;
  }

  dispose(): void { this.closeAll(); this.views.clear(); }
}
