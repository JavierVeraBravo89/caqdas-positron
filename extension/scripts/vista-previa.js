// Vista previa de los paneles en un navegador, sin Positron: levanta el
// simulador con el proyecto de referencia y sirve cada página de media/ con un
// reemplazo de acquireVsCodeApi que reenvía las llamadas por HTTP.
//
//   npm run build && node scripts/vista-previa.js [puerto]
//   abrir http://127.0.0.1:<puerto>/
//
// Las acciones de la extensión (diálogos, abrir pasajes, consola de R) se
// simulan: los diálogos de guardar escriben en una carpeta temporal.
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const { MockProject } = require(path.join(root, 'out/src/mock/store'));
const { loadReference, findReferenceDir } = require(path.join(root, 'out/src/mock/reference'));
const { startMockServer } = require(path.join(root, 'out/src/mock/server'));
const { loadReferenceMedia } = require(path.join(root, 'out/src/mock/stageB-medios'));
const { QdaClient } = require(path.join(root, 'out/src/rpc/client'));

const PAGES = {
  inicio: { script: 'inicio.js', title: 'Inicio' },
  casos: { script: 'casos.js', title: 'Casos y variables' },
  memos: { script: 'memos.js', title: 'Memos' },
  recuperar: { script: 'recuperar.js', title: 'Recuperar y buscar' },
  analisis: { script: 'analisis.js', title: 'Análisis', vendor: true },
  importar: { script: 'importar.js', title: 'Importar documentos' },
  planilla: { script: 'planilla.js', title: 'Planilla' },
  mapas: { script: 'mapas.js', title: 'Mapas conceptuales', vendor: true },
  medios: { script: 'medios.js', title: 'Imagen, audio o video', styles: ['medios.css'] },
};
const KIND_TO_PAGE = { cases: 'casos', memo: 'memos', retrieve: 'recuperar', analysis: 'analisis', import: 'importar', table: 'planilla', media: 'medios', maps: 'mapas' };
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', wav: 'audio/wav', mp3: 'audio/mpeg', ogg: 'audio/ogg', webm: 'video/webm', mp4: 'video/mp4' };

async function main() {
  const ref = findReferenceDir(root);
  const project = new MockProject();
  // Medios extra para la vista previa: QDA_VISTA_MEDIOS=/carpeta (por ejemplo, un video con su .vtt).
  project.registerOpenable(ref, (p) => {
    loadReference(p, ref);
    loadReferenceMedia(p, path.join(ref, 'medios'));
    if (process.env.QDA_VISTA_MEDIOS) loadReferenceMedia(p, process.env.QDA_VISTA_MEDIOS);
  });
  const mock = await startMockServer({ project });
  const client = new QdaClient({ baseUrl: mock.url, token: mock.token });
  const opened = await client.call('project.open', { path: ref, user: 'Javier' });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'qda-vista-'));
  const log = [];

  const host = async (name, a) => {
    log.push({ name, a });
    switch (name) {
      case 'context': return { connected: true, project: opened.project, mock: true, rPrefix: "p <- codifica::qda_open('mi-proyecto.qda', user = 'Javier')", sessionSync: false };
      case 'saveFile': return path.join(tmp, a.defaultName || 'archivo');
      case 'prompt': return 'Caso de prueba';
      case 'confirm': return true;
      case 'pickTarget': return { type: 'project', guid: opened.project.project_guid, label: opened.project.name };
      case 'saveImage': { const f = path.join(tmp, a.defaultName); fs.writeFileSync(f, a.format === 'png' ? Buffer.from(String(a.data).replace(/^data:[^,]*,/, ''), 'base64') : a.data); return f; }
      case 'openPanel': return { navigate: `/${KIND_TO_PAGE[a.kind]}?args=${encodeURIComponent(JSON.stringify(a.args || null))}` };
      case 'mediaUri': { const m = await client.call('source.media', { guid: a.guid }); return { media: m.media, uri: `/archivo?p=${encodeURIComponent(m.media.path)}` }; }
      case 'openPassage': if (a.kind && a.kind !== 'text') return { navigate: `/medios?args=${encodeURIComponent(JSON.stringify({ guid: a.source_guid, focus: a }))}` }; return true;
      default: return true;
    }
  };

  const shim = `window.acquireVsCodeApi = () => {
    let st = JSON.parse(sessionStorage.getItem('st:' + location.pathname) || 'null');
    return {
      getState: () => st, setState: (s) => { st = s; sessionStorage.setItem('st:' + location.pathname, JSON.stringify(s)); },
      postMessage: async (m) => {
        const r = await fetch('/puente', { method: 'POST', body: JSON.stringify(m) }).then((x) => x.json());
        if (r.result && r.result.navigate) { location.href = r.result.navigate; return; }
        window.dispatchEvent(new MessageEvent('message', { data: { type: 'reply', id: m.id, ...r } }));
        if (r.ok && m.type === 'rpc' && /\\.(add|remove|save|delete|assign|setValues|create|update|move|merge|import|importQdc)$/.test(m.method)) {
          window.dispatchEvent(new MessageEvent('message', { data: { type: 'revision', method: m.method } }));
        }
      },
    };
  };`;

  const page = (name, args) => {
    const p = PAGES[name];
    const vendor = p.vendor ? ['vega.min.js', 'vega-lite.min.js', 'vega-embed.min.js', 'cytoscape.min.js'].map((f) => `<script src="/media/vendor/${f}"></script>`).join('') : '';
    return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>${p.title}</title>
<link rel="stylesheet" href="/media/comun.css">${(p.styles || []).map((s) => `<link rel="stylesheet" href="/media/${s}">`).join('')}<link rel="stylesheet" href="/tema.css"></head>
<body><div id="app"></div><script>${shim}window.QDA_ARGS = ${JSON.stringify(args ?? null)};</script>${vendor}
<script src="/media/comun.js"></script><script src="/media/${p.script}"></script></body></html>`;
  };

  // Variables de tema claro de VS Code, para que la vista previa se parezca.
  const tema = `:root{--vscode-font-family:-apple-system,"Segoe UI",Ubuntu,sans-serif;--vscode-font-size:13px;--vscode-foreground:#3b3b3b;--vscode-editor-background:#ffffff;--vscode-sideBar-background:#f8f8f8;--vscode-button-background:#005fb8;--vscode-button-foreground:#fff;--vscode-button-hoverBackground:#0258a8;--vscode-button-secondaryBackground:#e5e5e5;--vscode-button-secondaryForeground:#3b3b3b;--vscode-button-secondaryHoverBackground:#ccc;--vscode-input-background:#fff;--vscode-input-foreground:#3b3b3b;--vscode-input-border:#cecece;--vscode-focusBorder:#005fb8;--vscode-panel-border:#e5e5e5;--vscode-descriptionForeground:#717171;--vscode-textLink-foreground:#005fb8;--vscode-textBlockQuote-background:#f8f8f8;--vscode-textCodeBlock-background:#f0f0f0;--vscode-editorWidget-background:#f8f8f8;--vscode-list-hoverBackground:#f2f2f2;--vscode-errorForeground:#d32f2f;--vscode-editor-font-family:Consolas,monospace;--vscode-editor-font-size:13px}`;

  const server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    if (req.method === 'POST' && u.pathname === '/puente') {
      let body = ''; for await (const c of req) body += c;
      const m = JSON.parse(body);
      let out;
      try {
        const result = m.type === 'rpc' ? await client.call(m.method, m.params) : await host(m.name, m.args);
        out = { ok: true, result };
      } catch (e) { out = { ok: false, error: { code: e.code || 'E_INTERNAL', message: e.message, details: e.details } }; }
      res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(out)); return;
    }
    if (u.pathname === '/archivo') {
      // Solo archivos que el simulador conoce como medios.
      const f = u.searchParams.get('p');
      const known = [...project.sources.values()].some((s) => s.media && s.media.path === f);
      if (!known || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
      const size = fs.statSync(f).size; const type = MIME[path.extname(f).slice(1).toLowerCase()] || 'application/octet-stream';
      const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range || '');
      if (range) {
        const a = range[1] ? Number(range[1]) : 0; const b = range[2] ? Number(range[2]) : size - 1;
        res.writeHead(206, { 'Content-Type': type, 'Content-Range': `bytes ${a}-${b}/${size}`, 'Accept-Ranges': 'bytes', 'Content-Length': b - a + 1 });
        fs.createReadStream(f, { start: a, end: b }).pipe(res); return;
      }
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': size, 'Accept-Ranges': 'bytes' }); fs.createReadStream(f).pipe(res); return;
    }
    if (u.pathname === '/tema.css') { res.writeHead(200, { 'Content-Type': 'text/css' }); res.end(tema); return; }
    if (u.pathname === '/log') { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(log)); return; }
    if (u.pathname.startsWith('/media/')) {
      const f = path.join(root, u.pathname);
      if (!f.startsWith(path.join(root, 'media')) || !fs.existsSync(f)) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': f.endsWith('.css') ? 'text/css' : f.endsWith('.svg') ? 'image/svg+xml' : 'text/javascript' }); fs.createReadStream(f).pipe(res); return;
    }
    const name = u.pathname.slice(1) || 'indice';
    if (PAGES[name]) {
      let args = null; try { args = JSON.parse(u.searchParams.get('args') || 'null'); } catch { /* nada */ }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page(name, args)); return;
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(`<h1>Vista previa</h1><ul>${Object.keys(PAGES).map((k) => `<li><a href="/${k}">${PAGES[k].title}</a></li>`).join('')}</ul><p>Archivos guardados en ${tmp}</p>`);
  });
  const port = Number(process.argv[2] || 7300);
  server.listen(port, '127.0.0.1', () => console.log(`Vista previa en http://127.0.0.1:${port}/ (archivos en ${tmp})`));
}
main();
