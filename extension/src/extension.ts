import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import { bundledCore, coreStatus, installCore, installedCoreVersion } from './core/install';
import { CoreHandle, CoreStartError, findRscript, rString, runR, startCore } from './core/process';
import { findReferenceDir, loadReference } from './mock/reference';
import { loadReferenceMedia, mediaKindOf } from './mock/stageB-medios';
import { MockServer, startMockServer } from './mock/server';
import { MockProject } from './mock/store';
import { SessionSync } from './positron/sessionSync';
import { QdaClient, QdaError } from './rpc/client';
import { Code, Guid, Note, NoteTarget, ProjectInfo, SourceSummary, WRITE_METHODS } from './rpc/types';
import { SCHEME, SourceDocuments, sourceUri } from './views/document';
import { CodesTree, ColorIcons, MemosTree, SourcesTree } from './views/trees';
import { PageOptions, WebviewHub } from './views/webview';

let mock: MockServer | undefined;
let core: CoreHandle | undefined;
let client: QdaClient | undefined;

/** Extensiones que se importan como planillas o como libro de códigos, en vez de como texto. */
const TABLE_EXT = new Set(['.csv', '.tsv', '.xlsx', '.xls', '.ods']);
const QDC_EXT = '.qdc';
const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'];
const AV_EXT = ['mp3', 'wav', 'ogg', 'oga', 'opus', 'flac', 'm4a', 'aac', 'weba', 'mp4', 'm4v', 'webm', 'ogv', 'mov'];
const IMPORT_FILTERS = {
  'Todo lo importable': ['txt', 'md', 'docx', 'odt', 'rtf', 'html', 'htm', 'pdf', 'srt', 'vtt', 'csv', 'tsv', 'xlsx', 'qdc', ...IMAGE_EXT, ...AV_EXT],
  'Documentos': ['txt', 'md', 'docx', 'odt', 'rtf', 'html', 'htm', 'pdf'],
  'Imágenes': IMAGE_EXT,
  'Audio y video (con su transcripción .vtt o .srt)': [...AV_EXT, 'vtt', 'srt'],
  'Transcripciones': ['srt', 'vtt', 'txt'],
  'Planillas y encuestas': ['csv', 'tsv', 'xlsx'],
  'Libro de códigos REFI-QDA': ['qdc'],
};

const PALETTE: [string, string][] = [
  ['Rojo', '#E74C3C'], ['Naranjo', '#E67E22'], ['Amarillo', '#F1C40F'], ['Verde', '#27AE60'], ['Verde agua', '#16A085'],
  ['Celeste', '#3498DB'], ['Azul', '#2E4A9E'], ['Morado', '#8E44AD'], ['Rosado', '#E84393'], ['Café', '#8D6E63'], ['Gris', '#7F8C8D'],
];

export function activate(ctx: vscode.ExtensionContext): void {
  const out = vscode.window.createOutputChannel('CAQDAS');
  const icons = new ColorIcons(vscode.Uri.joinPath(ctx.globalStorageUri, 'colores'));
  const docs = new SourceDocuments();
  const sync = new SessionSync();
  const sources = new SourcesTree((paths) => routeImports(paths));
  const codes = new CodesTree(icons);
  const memos = new MemosTree();
  let project: (ProjectInfo & { mock: boolean }) | undefined;
  let unsubscribe: (() => void) | undefined;

  const hub = new WebviewHub(ctx.extensionUri, (name, args, from) => hostAction(name, args, from));
  const codesView = vscode.window.createTreeView('qda.codes', { treeDataProvider: codes, dragAndDropController: codes, canSelectMany: true });
  const sourcesView = vscode.window.createTreeView('qda.sources', { treeDataProvider: sources, dragAndDropController: sources, canSelectMany: true });
  ctx.subscriptions.push(
    out, sync, docs, hub, codesView, sourcesView,
    vscode.window.registerTreeDataProvider('qda.memos', memos),
    vscode.window.registerWebviewViewProvider('qda.home', {
      resolveWebviewView: (view) => {
        const d = hub.attach(view.webview, { title: 'Inicio', script: 'inicio.js' });
        view.onDidDispose(() => d.dispose());
      },
    }, { webviewOptions: { retainContextWhenHidden: true } }),
    vscode.workspace.registerTextDocumentContentProvider(SCHEME, docs),
    vscode.languages.registerHoverProvider({ scheme: SCHEME }, docs),
    vscode.window.onDidChangeVisibleTextEditors((eds) => eds.filter((e) => e.document.uri.scheme === SCHEME).forEach((e) => docs.decorate(e))),
  );

  const user = () => vscode.workspace.getConfiguration('qda').get<string>('user') || os.userInfo().username;
  const refreshTrees = () => { sources.refresh(); codes.refresh(); memos.refresh(); };
  const setClient = (c: QdaClient | undefined) => {
    client = c; sources.client = c; codes.client = c; docs.client = c; memos.client = c; hub.client = c;
  };
  const need = (): QdaClient => {
    if (!client) throw new QdaError('E_NO_PROJECT', 'Primero abre o crea un proyecto desde el panel «Inicio».');
    return client;
  };

  /** Cierra las pestañas de fuentes del proyecto (esquema qda:), incluidas las que no están a la vista. */
  const closeSourceTabs = async () => {
    const tabs = vscode.window.tabGroups.all.flatMap((g) => g.tabs).filter((t) => {
      const input = t.input;
      return input instanceof vscode.TabInputText && input.uri.scheme === SCHEME;
    });
    if (tabs.length) await vscode.window.tabGroups.close(tabs, true).then(undefined, () => false);
  };

  const shutdown = async () => {
    unsubscribe?.(); unsubscribe = undefined;
    setClient(undefined);
    project = undefined;
    await closeSourceTabs();
    docs.clear();
    hub.closeAll();
    sync.code = undefined; sync.hide();
    await mock?.close(); mock = undefined;
    core?.stop(); core = undefined;
    refreshTrees();
    hub.broadcast({ type: 'context' });
    await vscode.commands.executeCommand('setContext', 'qda.connected', false);
  };

  const attach = async (c: QdaClient, projectPath: string, opts: { syncCode?: string; create?: string; mock?: boolean } = {}) => {
    const r = opts.create
      ? await c.call('project.create', { path: projectPath, name: opts.create, user: user() })
      : await c.call('project.open', { path: projectPath, user: user() });
    setClient(c);
    project = { ...r.project, mock: !!opts.mock };
    await docs.loadCodes();
    sync.code = opts.syncCode;
    unsubscribe = c.onRevision((method) => {
      refreshTrees();
      void docs.refresh();
      hub.broadcast({ type: 'revision', method });
      if (WRITE_METHODS.has(method)) {
        void sync.afterWrite().then((o) => out.appendLine(`sincronización de sesión: ${JSON.stringify(o)}`));
      }
    });
    refreshTrees();
    hub.broadcast({ type: 'context' });
    await vscode.commands.executeCommand('setContext', 'qda.connected', true);
    out.appendLine(`Proyecto «${r.project.name}» abierto en revisión ${r.revision} (${c.baseUrl}).`);
    vscode.window.showInformationMessage(`Proyecto «${r.project.name}» abierto. Usa el panel «Inicio» para importar material y analizar.`);
    if (opts.syncCode) void sync.afterWrite();
  };

  const guard = (fn: (...a: any[]) => Promise<void>) => async (...a: any[]) => {
    try { await fn(...a); } catch (e) { showError(e); }
  };
  const showError = (e: unknown) => {
    const msg = e instanceof QdaError ? (e.code === 'E_NOT_IMPLEMENTED' ? e.message : `${e.message} (${e.code})`) : (e as Error).message ?? String(e);
    out.appendLine(msg);
    if (e instanceof CoreStartError && e.stderr) out.appendLine(e.stderr);
    vscode.window.showErrorMessage(msg, 'Ver detalle').then((b) => { if (b) out.show(); });
  };

  const rscript = async (): Promise<string> => {
    const conf = vscode.workspace.getConfiguration('qda').get<string>('rscriptPath') || undefined;
    const found = findRscript(conf, await sync.rBinaryPath());
    if (!found) throw new CoreStartError('No encuentro R (Rscript). Indica su ruta en el ajuste «qda.rscriptPath», o prueba la interfaz con el simulador.');
    return found;
  };

  /**
   * Instala (o actualiza) el paquete R que viene dentro de la extensión.
   * Devuelve true si quedó instalado.
   */
  const installBundledCore = async (rs: string): Promise<boolean> => {
    const core = bundledCore(ctx.extensionPath);
    if (!core) throw new Error('Esta copia de la extensión no trae el paquete R. Instálalo a mano: install.packages("codifica_<versión>.tar.gz", repos = NULL, type = "source").');
    out.show(true);
    out.appendLine(`Instalando codifica ${core.version} con ${rs}…`);
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `CAQDAS: instalando el paquete R codifica ${core.version} (la primera vez puede tardar unos minutos)…` }, async () => {
      await installCore(rs, core, (chunk) => out.append(chunk));
    });
    coreChecked = rs;
    vscode.window.showInformationMessage(`Paquete R codifica ${core.version} instalado.`);
    return true;
  };

  /**
   * Antes de usar el núcleo, mira si el paquete R está y si su versión es la
   * que trae la extensión. Si falta o es antigua, ofrece instalarlo. Se revisa
   * una vez por sesión y por Rscript.
   */
  let coreChecked: string | undefined;
  const ensureCore = async (rs: string): Promise<void> => {
    if (coreChecked === rs) return;
    const core = bundledCore(ctx.extensionPath);
    if (!core) { coreChecked = rs; return; }
    const st = coreStatus(await installedCoreVersion(rs), core.version);
    if (st.state === 'ok' || st.state === 'newer') { coreChecked = rs; return; }
    const msg = st.state === 'missing'
      ? 'El paquete R codifica no está instalado en este R. La extensión lo trae y puede instalarlo ahora (baja de CRAN las dependencias que falten).'
      : `Este R tiene codifica ${st.installed}, y la extensión trae ${core.version}. Conviene actualizarlo.`;
    const yes = st.state === 'missing' ? 'Instalar' : 'Actualizar';
    const later = st.state === 'missing' ? undefined : 'Seguir con la versión instalada';
    const pick = await vscode.window.showWarningMessage(msg, { modal: true }, ...[yes, later].filter((x): x is string => !!x));
    if (pick === yes) { await installBundledCore(rs); return; }
    if (pick === later) { coreChecked = rs; return; }
    throw new Error('Sin el paquete R codifica no se puede abrir un proyecto. Puedes probar la interfaz con el simulador.');
  };

  /** Abre (o crea) un archivo .qda con el núcleo R real. */
  const openWithCore = async (file: string, create?: string) => {
    await shutdown();
    const rs = await rscript();
    await ensureCore(rs);
    await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'CAQDAS: iniciando el núcleo R…' }, async () => {
      core = await startCore(rs, {
        onExit: (code, stderr) => {
          out.appendLine(`El núcleo R terminó (código ${code}).\n${stderr}`);
          if (client) vscode.window.showWarningMessage('El núcleo R se cerró. Vuelve a abrir el proyecto.');
          void shutdown();
        },
      });
      out.appendLine(`Núcleo codifica ${core.packageVersion} en ${core.url} (pid ${core.pid}, ${rs}).`);
      const norm = file.replace(/\\/g, '/');
      await attach(new QdaClient({ baseUrl: core.url, token: core.token }), file, {
        create,
        syncCode: `if (requireNamespace("codifica", quietly = TRUE)) codifica::qda_sync(${rString(norm)})`,
      });
    });
  };

  // ------------------------------------------------------------ paneles

  const pages: Record<string, (args?: any) => [string, PageOptions]> = {
    cases: () => ['cases', { title: 'Casos y variables', script: 'casos.js' }],
    memo: (args) => ['memos', { title: 'Memos', script: 'memos.js', args }],
    retrieve: (args) => ['retrieve', { title: 'Recuperar y buscar', script: 'recuperar.js', args }],
    analysis: (args) => ['analysis', { title: 'Análisis', script: 'analisis.js', vendor: ['vega', 'cytoscape'], args }],
    maps: (args) => ['maps', { title: 'Mapas conceptuales', script: 'mapas.js', vendor: ['cytoscape'], args }],
    import: (args) => ['import', { title: 'Importar documentos', script: 'importar.js', args }],
    table: (args) => [`table:${args.path}`, { title: `Planilla: ${path.basename(args.path)}`, script: 'planilla.js', args }],
    media: (args) => [`media:${args.guid}`, { title: args.name ?? 'Medio', script: 'medios.js', styles: ['medios.css'], args, resourceRoots: [args.root] }],
  };
  const openPanel = (kind: string, args?: any) => {
    need();
    const p = pages[kind];
    if (!p) throw new Error(`Panel desconocido: ${kind}`);
    const [key, page] = p(args);
    hub.open(key, page);
  };

  /**
   * Reparte archivos: planillas al asistente, .qdc al libro de códigos,
   * imágenes, audio y video (con su transcripción del mismo nombre) directo al
   * núcleo, y el resto a importar documentos.
   */
  async function routeImports(paths: string[]): Promise<void> {
    try {
      need();
      const stem = (f: string) => path.basename(f, path.extname(f)).toLowerCase();
      const media = paths.filter((f) => mediaKindOf(f));
      const avStems = new Set(media.filter((f) => mediaKindOf(f) !== 'image').map(stem));
      const docsToImport: string[] = [];
      for (const f of paths) {
        const ext = path.extname(f).toLowerCase();
        if (media.includes(f)) continue;
        if (avStems.has(stem(f)) && !TABLE_EXT.has(ext) && ext !== QDC_EXT) media.push(f); // transcripción
        else if (TABLE_EXT.has(ext)) openPanel('table', { path: f });
        else if (ext === QDC_EXT) await importQdc(f);
        else docsToImport.push(f);
      }
      if (media.length) await importMediaFiles(media);
      if (docsToImport.length) openPanel('import', { paths: docsToImport });
    } catch (e) { showError(e); }
  }

  /** Importa imágenes, audio y video, y abre el primero en su visor. */
  async function importMediaFiles(files: string[]): Promise<void> {
    const c = need();
    const r = await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: `CAQDAS: importando ${files.filter((f) => mediaKindOf(f)).length} archivo(s) de imagen, audio o video…` },
      () => c.call('source.import', { paths: files }));
    const rep = r.report;
    for (const w of rep.warnings ?? []) out.appendLine(`${path.basename(w.path)}: ${w.message}`);
    const lines = [
      rep.imported.length ? `Importé ${rep.imported.map((s) => s.name).join(', ')}.` : 'No se importó ningún archivo.',
      ...rep.skipped.map((s) => `Omití ${path.basename(s.path)}: ${s.reason}.`),
      ...(rep.warnings ?? []).map((w) => w.message),
    ];
    const show = rep.skipped.length && !rep.imported.length ? vscode.window.showWarningMessage : vscode.window.showInformationMessage;
    void show(lines.join(' '));
    const first = rep.imported[0];
    if (first) await openMedia(first.guid, first.name);
  }

  /** Abre una fuente de imagen, audio o video en su visor, opcionalmente en un lugar. */
  async function openMedia(guid: Guid, name: string, focus?: unknown): Promise<void> {
    const c = need();
    const m = await c.call('source.media', { guid });
    openPanel('media', { guid, name, root: path.dirname(m.media.path), focus });
  }

  async function importQdc(file?: string): Promise<void> {
    const c = need();
    if (!file) {
      const pick = await vscode.window.showOpenDialog({ canSelectFiles: true, filters: { 'Libro de códigos REFI-QDA': ['qdc'] }, openLabel: 'Importar libro de códigos' });
      if (!pick?.length) return;
      file = pick[0].fsPath;
    }
    const r = await c.call('codebook.importQdc', { path: file });
    const w = r.warnings?.length ? ` Avisos: ${r.warnings.join(' ')}` : '';
    vscode.window.showInformationMessage(`Importé ${r.codes.length} código(s) de ${path.basename(file)}.${w}`);
  }

  async function exportQdc(): Promise<void> {
    const c = need();
    const base = project?.mock ? os.homedir() : path.dirname(project?.path ?? os.homedir());
    const target = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(base, 'libro-de-codigos.qdc')), filters: { 'Libro de códigos REFI-QDA': ['qdc'] } });
    if (!target) return;
    await c.call('codebook.exportQdc', { path: target.fsPath });
    vscode.window.showInformationMessage(`Libro de códigos guardado en ${target.fsPath}. Se puede abrir en ATLAS.ti, MAXQDA, NVivo y otros programas compatibles con REFI-QDA.`);
  }

  async function backupProject(): Promise<void> {
    const c = need();
    const r = await vscode.window.withProgress(
      { location: vscode.ProgressLocation.Notification, title: 'Respaldando el proyecto…' },
      () => c.call('project.backup', {}));
    const mb = (r.bytes / 1048576).toFixed(1);
    out.appendLine(`Respaldo guardado en ${r.path} (${mb} MB).`);
    const pick = await vscode.window.showInformationMessage(
      `Respaldo guardado (${mb} MB): ${path.basename(r.path)}. Para recuperarlo, ábrelo con «QDA: Abrir proyecto».`,
      'Mostrar carpeta');
    if (pick) await vscode.commands.executeCommand('revealFileInOS', vscode.Uri.file(r.path));
  }

  async function openPassage(guid: Guid, name: string, start?: number, end?: number, extra: { kind?: string; region?: unknown; time?: unknown } = {}): Promise<void> {
    let kind = extra.kind;
    if (!kind || kind === 'text') {
      const s = client ? (await client.call('source.list', {})).sources.find((x) => x.guid === guid) : undefined;
      if (s?.kind && s.kind !== 'text') kind = s.kind;
    }
    if (kind && kind !== 'text') {
      const focus = extra.region ? { region: extra.region } : extra.time ? { time: extra.time } : start !== undefined ? { start, end, kind: 'text' } : undefined;
      await openMedia(guid, name, focus);
      return;
    }
    const doc = await vscode.workspace.openTextDocument(sourceUri(guid, name));
    const ed = await vscode.window.showTextDocument(doc, { preview: false, viewColumn: vscode.ViewColumn.One });
    await docs.refresh([guid]);
    docs.decorate(ed);
    if (start !== undefined && end !== undefined) docs.reveal(ed, start, end);
  }

  /** Elige una entidad a la que vincular un memo. */
  async function pickTarget(): Promise<(NoteTarget & { label: string }) | undefined> {
    const c = need();
    const kind = await vscode.window.showQuickPick([
      { label: 'Proyecto', value: 'project' }, { label: 'Fuente', value: 'source' }, { label: 'Código', value: 'code' }, { label: 'Caso', value: 'case' },
    ], { placeHolder: '¿A qué quieres vincular el memo?' });
    if (!kind) return undefined;
    if (kind.value === 'project') return { type: 'project', guid: project!.project_guid, label: project!.name };
    let items: { label: string; guid: Guid }[] = [];
    if (kind.value === 'source') items = (await c.call('source.list', {})).sources.map((s) => ({ label: s.name, guid: s.guid }));
    if (kind.value === 'case') items = (await c.call('case.list', {})).cases.map((s) => ({ label: s.name, guid: s.guid }));
    if (kind.value === 'code') items = docs.codeList().map((x) => ({ label: x.path, guid: x.guid }));
    const pick = await vscode.window.showQuickPick(items, { placeHolder: kind.label });
    return pick ? { type: kind.value as NoteTarget['type'], guid: pick.guid, label: pick.label } : undefined;
  }

  const rPrefix = () => {
    if (!project) return '';
    if (project.mock) return `# Simulador: con un proyecto real, pon aquí la ruta de tu archivo .qda\np <- codifica::qda_open('mi-proyecto.qda', user = ${rString(user())})`;
    return `p <- codifica::qda_open(${rString(project.path.replace(/\\/g, '/'))}, user = ${rString(user())})`;
  };

  // --------------------------------------------------------- acciones de página

  async function hostAction(name: string, a: any, from?: vscode.Webview): Promise<unknown> {
    switch (name) {
      case 'mediaUri': {
        const m = await need().call('source.media', { guid: a.guid });
        return { media: m.media, uri: from ? from.asWebviewUri(vscode.Uri.file(m.media.path)).toString() : vscode.Uri.file(m.media.path).toString() };
      }
      case 'context':
        return { connected: !!client, project: project ?? null, mock: !!project?.mock, rPrefix: rPrefix(), sessionSync: !!sync.code };
      case 'openPanel': openPanel(a.kind, a.args); return true;
      case 'command': {
        if (typeof a.id !== 'string' || !a.id.startsWith('qda.')) throw new Error('Comando no permitido.');
        await vscode.commands.executeCommand(a.id, ...(a.args ?? []));
        return true;
      }
      case 'importFiles': {
        need();
        const filters = a.tables ? { 'Planillas y encuestas': ['csv', 'tsv', 'xlsx'] } : IMPORT_FILTERS;
        const pick = await vscode.window.showOpenDialog({ canSelectMany: true, canSelectFiles: true, filters, openLabel: 'Importar' });
        if (pick?.length) await routeImports(pick.map((u) => u.fsPath));
        return true;
      }
      case 'importUris': {
        const paths = (a.uris as string[]).map((u) => { try { return vscode.Uri.parse(u); } catch { return undefined; } }).filter((u): u is vscode.Uri => u?.scheme === 'file').map((u) => u.fsPath);
        await routeImports(paths);
        return true;
      }
      case 'importDropped': {
        // Los archivos soltados en la página llegan como contenido: se guardan
        // con su nombre original en una carpeta temporal y se importan desde ahí.
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qda-soltado-'));
        const paths: string[] = [];
        for (const f of a.files as { name: string; base64: string }[]) {
          const safe = path.basename(String(f.name)).replace(/[\\/:*?"<>|]/g, '_') || 'archivo';
          const p = path.join(dir, safe);
          fs.writeFileSync(p, Buffer.from(f.base64, 'base64'));
          paths.push(p);
        }
        await routeImports(paths);
        return true;
      }
      case 'importQdc': await importQdc(); return true;
      case 'exportQdc': await exportQdc(); return true;
      case 'backup': await backupProject(); return true;
      case 'prompt': return (await vscode.window.showInputBox({ prompt: a.prompt, value: a.value })) ?? null;
      case 'confirm': return (await vscode.window.showWarningMessage(a.message, { modal: true }, a.ok ?? 'Aceptar')) === (a.ok ?? 'Aceptar');
      case 'copy': await vscode.env.clipboard.writeText(String(a.text)); return true;
      case 'runR': return sync.runVisible(String(a.code));
      case 'saveFile': {
        const base = project && !project.mock ? path.dirname(project.path) : path.join(os.homedir(), 'Documents');
        const t = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(fs.existsSync(base) ? base : os.homedir(), a.defaultName ?? 'tabla.csv')), filters: a.filters });
        return t?.fsPath ?? null;
      }
      case 'saveImage': {
        const fmt = a.format === 'svg' ? 'svg' : 'png';
        const base = project && !project.mock ? path.dirname(project.path) : path.join(os.homedir(), 'Documents');
        const t = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(fs.existsSync(base) ? base : os.homedir(), a.defaultName ?? `grafico.${fmt}`)), filters: fmt === 'svg' ? { SVG: ['svg'] } : { PNG: ['png'] } });
        if (!t) return null;
        const data = String(a.data);
        fs.writeFileSync(t.fsPath, fmt === 'png' ? Buffer.from(data.replace(/^data:[^,]*,/, ''), 'base64') : data);
        vscode.window.showInformationMessage(`Gráfico guardado en ${t.fsPath}.`);
        return t.fsPath;
      }
      case 'openPassage': await openPassage(a.source_guid, a.name ?? 'fuente', a.start, a.end, { kind: a.kind, region: a.region, time: a.time }); return true;
      case 'pickTarget': return (await pickTarget()) ?? null;
      default: throw new Error(`Acción desconocida: ${name}`);
    }
  }

  // ------------------------------------------------------------ comandos

  const codeArg = (c?: Code): Code | undefined => c ?? codesView.selection[0];
  const pickCode = async (placeHolder: string, exclude?: Guid, extra: { label: string; guid: Guid | null }[] = []) => {
    const items = [...extra, ...docs.codeList().filter((x) => x.guid !== exclude).map((x) => ({ label: x.path, guid: x.guid as Guid | null }))];
    return vscode.window.showQuickPick(items, { placeHolder });
  };
  const sourceArgs = (s?: SourceSummary, many?: SourceSummary[]): SourceSummary[] => (many?.length ? many : s ? [s] : [...sourcesView.selection]);

  ctx.subscriptions.push(
    vscode.commands.registerCommand('qda.newProject', guard(async () => {
      const target = await vscode.window.showSaveDialog({ defaultUri: vscode.Uri.file(path.join(os.homedir(), 'Documents', 'mi-proyecto.qda')), filters: { 'Proyecto CAQDAS': ['qda'] }, saveLabel: 'Crear proyecto' });
      if (!target) return;
      if (fs.existsSync(target.fsPath)) throw new Error('Ya existe un archivo con ese nombre. Usa «Abrir proyecto» o elige otro nombre.');
      const name = await vscode.window.showInputBox({ prompt: 'Nombre del proyecto', value: path.basename(target.fsPath, '.qda') });
      if (!name) return;
      await openWithCore(target.fsPath, name);
    })),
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
      await ensureCore(rs);
      await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'CAQDAS: creando el proyecto de ejemplo…' }, async () => {
        await runR(rs, `if (file.exists(${rString(file.replace(/\\/g, '/'))})) file.remove(${rString(file.replace(/\\/g, '/'))}); invisible(codifica::qda_example(${rString(file.replace(/\\/g, '/'))}, user = ${rString(user())}))`);
      });
      await openWithCore(file);
    })),
    vscode.commands.registerCommand('qda.installCore', guard(async () => {
      const rs = await rscript();
      const core = bundledCore(ctx.extensionPath);
      const installed = await installedCoreVersion(rs);
      if (core && installed) {
        const st = coreStatus(installed, core.version);
        const msg = st.state === 'ok' ? `codifica ${installed} ya está instalado en ${rs}. ¿Reinstalarlo?` : `Este R tiene codifica ${installed}; la extensión trae ${core.version}. ¿Instalar ${core.version}?`;
        if (await vscode.window.showInformationMessage(msg, { modal: true }, 'Instalar') !== 'Instalar') return;
      }
      await installBundledCore(rs);
    })),
    vscode.commands.registerCommand('qda.mock.start', guard(async () => {
      let ref = findReferenceDir(ctx.extensionPath);
      if (!ref) {
        const pick = await vscode.window.showOpenDialog({ canSelectFolders: true, canSelectFiles: false, openLabel: 'Usar como referencia' });
        if (!pick?.length) return;
        ref = pick[0].fsPath;
      }
      await shutdown();
      const proj = new MockProject();
      const refDir = ref;
      proj.registerOpenable(refDir, (p) => { loadReference(p, refDir); loadReferenceMedia(p, path.join(refDir, 'medios')); });
      mock = await startMockServer({ project: proj });
      await attach(new QdaClient({ baseUrl: mock.url, token: mock.token }), refDir, { mock: true });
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
    vscode.commands.registerCommand('qda.refresh', guard(async () => { refreshTrees(); await docs.refresh(); hub.broadcast({ type: 'revision' }); })),
    vscode.commands.registerCommand('qda.openSource', guard(async (guid: Guid, name: string, kind?: string) => openPassage(guid, name, undefined, undefined, { kind }))),
    vscode.commands.registerCommand('qda.panel.media', guard(async (s?: SourceSummary) => {
      const c = need();
      const list = (await c.call('source.list', {})).sources.filter((x) => x.kind && x.kind !== 'text');
      const chosen = list.length === 1 ? list[0]
        : (await vscode.window.showQuickPick(list.map((x) => ({ label: x.name, description: x.kind, src: x })), { placeHolder: 'Imagen, audio o video a abrir' }))?.src;
      const pick = s && !Array.isArray(s) && s.guid ? s : chosen;
      if (!pick) { if (!list.length) vscode.window.showInformationMessage('El proyecto no tiene imágenes, audios ni videos. Impórtalos desde el panel «Inicio».'); return; }
      await openMedia(pick.guid, pick.name);
    })),
    vscode.commands.registerCommand('qda.import', guard(async () => { await hostAction('importFiles', {}); })),
    vscode.commands.registerCommand('qda.importQdc', guard(() => importQdc())),
    vscode.commands.registerCommand('qda.exportQdc', guard(exportQdc)),
    vscode.commands.registerCommand('qda.backupProject', guard(backupProject)),
    vscode.commands.registerCommand('qda.panel.cases', guard(async () => openPanel('cases'))),
    vscode.commands.registerCommand('qda.panel.memos', guard(async () => openPanel('memo'))),
    vscode.commands.registerCommand('qda.panel.retrieve', guard(async () => openPanel('retrieve', { tab: 'segmentos' }))),
    vscode.commands.registerCommand('qda.panel.search', guard(async () => openPanel('retrieve', { tab: 'buscar' }))),
    vscode.commands.registerCommand('qda.panel.analysis', guard(async () => openPanel('analysis'))),
    vscode.commands.registerCommand('qda.panel.maps', guard(async () => openPanel('maps'))),

    // Libro de códigos (U2)
    vscode.commands.registerCommand('qda.code.add', guard(async (parent?: Code) => {
      const c = need();
      const name = await vscode.window.showInputBox({ prompt: parent ? `Subcódigo de «${parent.name}»` : 'Nombre del código nuevo' });
      if (!name?.trim()) return;
      const color = parent?.color ?? PALETTE[docs.codeList().length % PALETTE.length][1];
      await c.call('code.create', { name: name.trim(), parent_guid: parent?.guid ?? null, color });
    })),
    vscode.commands.registerCommand('qda.code.addChild', guard(async (code?: Code) => {
      const parent = codeArg(code);
      await vscode.commands.executeCommand('qda.code.add', parent);
    })),
    vscode.commands.registerCommand('qda.code.rename', guard(async (code?: Code) => {
      const c = need(); const x = codeArg(code); if (!x) return;
      const name = await vscode.window.showInputBox({ prompt: 'Nuevo nombre', value: x.name });
      if (name?.trim() && name !== x.name) await c.call('code.update', { guid: x.guid, fields: { name: name.trim() } });
    })),
    vscode.commands.registerCommand('qda.code.color', guard(async (code?: Code) => {
      const c = need(); const x = codeArg(code); if (!x) return;
      const items = [...PALETTE.map(([label, hex]) => ({ label, description: hex, iconPath: icons.uri(hex) as vscode.Uri, hex: hex as string | null })),
        { label: 'Otro color…', description: 'código hexadecimal', hex: 'otro' }, { label: 'Sin color', description: '', hex: null }];
      const pick = await vscode.window.showQuickPick(items, { placeHolder: `Color de «${x.name}»` });
      if (!pick) return;
      let hex = pick.hex;
      if (hex === 'otro') {
        hex = (await vscode.window.showInputBox({ prompt: 'Color en hexadecimal, por ejemplo #3498DB', value: x.color ?? '#', validateInput: (v) => (/^#[0-9a-fA-F]{6}$/.test(v) ? undefined : 'Escribe # y seis dígitos hexadecimales.') })) ?? null;
        if (!hex) return;
      }
      await c.call('code.update', { guid: x.guid, fields: { color: hex ? hex.toUpperCase() : null } });
    })),
    vscode.commands.registerCommand('qda.code.describe', guard(async (code?: Code) => {
      const c = need(); const x = codeArg(code); if (!x) return;
      const d = await vscode.window.showInputBox({ prompt: `Definición de «${x.name}» (cuándo se usa)`, value: x.description ?? '' });
      if (d !== undefined) await c.call('code.update', { guid: x.guid, fields: { description: d || null } });
    })),
    vscode.commands.registerCommand('qda.code.toggleCodable', guard(async (code?: Code) => {
      const c = need(); const x = codeArg(code); if (!x) return;
      await c.call('code.update', { guid: x.guid, fields: { is_codable: !x.is_codable } });
    })),
    vscode.commands.registerCommand('qda.code.move', guard(async (code?: Code) => {
      const c = need(); const x = codeArg(code); if (!x) return;
      const pick = await pickCode(`Mover «${x.name}» dentro de…`, x.guid, [{ label: '(nivel superior)', guid: null }]);
      if (!pick) return;
      const sibs = pick.guid ? (docs.codeList().find((y) => y.guid === pick.guid)?.children ?? []) : (await c.call('code.list', {})).codes;
      await c.call('code.move', { guid: x.guid, parent_guid: pick.guid, position: sibs.filter((y) => y.guid !== x.guid).length });
    })),
    vscode.commands.registerCommand('qda.code.merge', guard(async (code?: Code) => {
      const c = need(); const x = codeArg(code); if (!x) return;
      const pick = await pickCode(`Fusionar «${x.name}» con… (sus codificaciones pasan al elegido)`, x.guid);
      if (!pick?.guid) return;
      const ok = await vscode.window.showWarningMessage(`¿Fusionar «${x.name}» dentro de «${pick.label}»? «${x.name}» desaparece y sus ${x.n_codings ?? 0} codificaciones y subcódigos pasan a «${pick.label}».`, { modal: true }, 'Fusionar');
      if (ok !== 'Fusionar') return;
      const r = await c.call('code.merge', { from_guid: x.guid, into_guid: pick.guid });
      vscode.window.showInformationMessage(`Fusionado: ${r.moved} codificación(es) movida(s).`);
    })),
    vscode.commands.registerCommand('qda.code.delete', guard(async (code?: Code) => {
      const c = need(); const x = codeArg(code); if (!x) return;
      if (x.children?.length) { vscode.window.showWarningMessage(`«${x.name}» tiene subcódigos. Muévelos o fusiónalos antes de borrarlo.`); return; }
      const ok = await vscode.window.showWarningMessage(`¿Borrar «${x.name}»? Se quitan sus ${x.n_codings ?? 0} codificaciones (el texto de las fuentes no cambia).`, { modal: true }, 'Borrar');
      if (ok !== 'Borrar') return;
      await c.call('code.delete', { guid: x.guid });
    })),
    vscode.commands.registerCommand('qda.code.segments', guard(async (code?: Code) => {
      const x = codeArg(code); if (!x) return;
      openPanel('retrieve', { tab: 'segmentos', code_guids: [x.guid] });
    })),
    vscode.commands.registerCommand('qda.code.memo', guard(async (code?: Code) => {
      const x = codeArg(code); if (!x) return;
      openPanel('memo', { targets: [{ type: 'code', guid: x.guid }], label: x.name });
    })),

    // Fuentes y casos (U3)
    vscode.commands.registerCommand('qda.source.assignCase', guard(async (s?: SourceSummary, many?: SourceSummary[]) => {
      const c = need();
      const list = sourceArgs(s, many);
      if (!list.length) return;
      const cases = (await c.call('case.list', {})).cases;
      const NEW = '$(add) Caso nuevo…';
      const pick = await vscode.window.showQuickPick([{ label: NEW, guid: '' }, ...cases.map((k) => ({ label: k.name, description: `${k.source_guids.length} fuentes`, guid: k.guid }))], { placeHolder: `Asignar ${list.length === 1 ? `«${list[0].name}»` : `${list.length} fuentes`} al caso…` });
      if (!pick) return;
      let guid = pick.guid;
      if (pick.label === NEW) {
        const name = await vscode.window.showInputBox({ prompt: 'Nombre del caso', value: list.length === 1 ? path.parse(list[0].name).name : '' });
        if (!name?.trim()) return;
        guid = (await c.call('case.save', { name: name.trim() })).case.guid;
      }
      await c.call('case.assign', { case_guid: guid, add: list.map((x) => ({ type: 'source' as const, guid: x.guid })) });
    })),
    vscode.commands.registerCommand('qda.source.removeCase', guard(async (s?: SourceSummary) => {
      const c = need(); const x = sourceArgs(s)[0]; if (!x) return;
      const cases = (await c.call('case.list', {})).cases.filter((k) => k.source_guids.includes(x.guid));
      if (!cases.length) { vscode.window.showInformationMessage(`«${x.name}» no está en ningún caso.`); return; }
      const pick = await vscode.window.showQuickPick(cases.map((k) => ({ label: k.name, guid: k.guid })), { placeHolder: 'Quitar del caso…' });
      if (pick) await c.call('case.assign', { case_guid: pick.guid, remove: [{ type: 'source', guid: x.guid }] });
    })),
    vscode.commands.registerCommand('qda.source.memo', guard(async (s?: SourceSummary) => {
      const x = sourceArgs(s)[0]; if (!x) return;
      openPanel('memo', { targets: [{ type: 'source', guid: x.guid }], label: x.name });
    })),

    // Memos (U4)
    vscode.commands.registerCommand('qda.memo.new', guard(async () => openPanel('memo', { targets: project ? [{ type: 'project', guid: project.project_guid }] : [], label: 'el proyecto' }))),
    vscode.commands.registerCommand('qda.memo.open', guard(async (n: Note) => openPanel('memo', { guid: n.guid }))),
    vscode.commands.registerCommand('qda.memo.delete', guard(async (n: Note) => {
      const c = need();
      const ok = await vscode.window.showWarningMessage(`¿Borrar el memo «${n.title || n.text.slice(0, 40)}»?`, { modal: true }, 'Borrar');
      if (ok === 'Borrar') await c.call('note.delete', { guid: n.guid });
    })),
    vscode.commands.registerCommand('qda.memoHere', guard(async () => {
      const ed = vscode.window.activeTextEditor;
      if (!ed || ed.document.uri.scheme !== SCHEME) return;
      const src = docs.sourceOf(ed); if (!src) return;
      const here = docs.selectionsAtCursor(ed);
      const items = [{ label: `Toda la fuente «${src.name}»`, target: { type: 'source' as const, guid: src.guid } },
        ...here.map((s) => ({ label: `Tramo ${s.label}`, target: { type: 'selection' as const, guid: s.guid } }))];
      const pick = items.length === 1 ? items[0] : await vscode.window.showQuickPick(items, { placeHolder: 'Escribir un memo sobre…' });
      if (pick) openPanel('memo', { targets: [pick.target], label: pick.target.type === 'source' ? src.name : `un tramo de ${src.name}` });
    })),

    // Codificación en el visor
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
        codeGuid = (await client.call('code.create', { name, color: PALETTE[docs.codeList().length % PALETTE.length][1] })).code.guid;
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
