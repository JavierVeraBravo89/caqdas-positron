/**
 * Prueba de concepto (ítem B3): ¿sirve positron.runtime.executeCode en modo
 * silencioso para refrescar el objeto `segmentos` en la sesión de R activa?
 *
 * Corre una batería de pruebas contra la consola de R abierta, hace algunas
 * preguntas que solo una persona puede responder mirando la pantalla, y deja
 * un informe en ~/qda-poc/.
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import * as vscode from 'vscode';
import type * as positron from 'positron';

type Api = typeof positron;

interface Step {
  id: string;
  titulo: string;
  resultado: 'pasa' | 'falla' | 'informativo' | 'error';
  ms?: number;
  datos: Record<string, unknown>;
}

interface ExecTrace {
  ms: number;
  started: boolean;
  completed: boolean;
  failed: string | null;
  finished: boolean;
  output: string[];
  error: string[];
  thenResult: unknown;
  thenError: string | null;
}

export function activate(ctx: vscode.ExtensionContext) {
  ctx.subscriptions.push(vscode.commands.registerCommand('qdaPoc.run', () => run().catch((e) => {
    vscode.window.showErrorMessage(`La prueba se interrumpió: ${(e as Error).message}`);
  })));
}

export function deactivate() {}

async function run() {
  const g = globalThis as { acquirePositronApi?: () => Api };
  const api = typeof g.acquirePositronApi === 'function' ? g.acquirePositronApi() : undefined;
  if (!api) {
    vscode.window.showErrorMessage('No encuentro la API de Positron: esta prueba solo corre dentro de Positron.');
    return;
  }

  const sessions = await api.runtime.getActiveSessions();
  const fg = await api.runtime.getForegroundSession();
  const rSession = (fg && fg.runtimeMetadata.languageId === 'r') ? fg : sessions.find((s) => s.runtimeMetadata.languageId === 'r');
  if (!rSession) {
    vscode.window.showWarningMessage('Abre una consola de R (y espera a que esté lista) antes de correr la prueba.');
    return;
  }
  const sid = rSession.metadata.sessionId;

  const go = await vscode.window.showInformationMessage(
    'La prueba toma unos 3 minutos. Deja visibles la consola de R y el panel Variables. '
      + 'Te haré algunas preguntas sobre lo que ves. Una de las pruebas escribe Sys.sleep(4) en la consola a propósito.',
    { modal: true }, 'Empezar',
  );
  if (go !== 'Empezar') return;

  const steps: Step[] = [];
  const events: unknown[] = [];
  const sub = api.runtime.onDidExecuteCode((e) => events.push({ t: Date.now(), ...shallow(e) }));

  const exec = (code: string, mode: string, sessionId = sid): Promise<ExecTrace> => new Promise((resolve) => {
    const tr: ExecTrace = { ms: 0, started: false, completed: false, failed: null, finished: false, output: [], error: [], thenResult: undefined, thenError: null };
    const t0 = performance.now();
    let settled = 0;
    const done = () => { if (++settled === 2) { tr.ms = Math.round(performance.now() - t0); resolve(tr); } };
    const timer = setTimeout(() => { tr.ms = Math.round(performance.now() - t0); resolve(tr); }, 20_000);
    api.runtime.executeCode('r', code, false, true, mode as positron.RuntimeCodeExecutionMode,
      'continue' as positron.RuntimeErrorBehavior, {
        onStarted: () => { tr.started = true; },
        onOutput: (m) => tr.output.push(m),
        onError: (m) => tr.error.push(m),
        onCompleted: () => { tr.completed = true; },
        onFailed: (e) => { tr.failed = e?.message ?? String(e); },
        onFinished: () => { tr.finished = true; clearTimeout(timer); done(); },
      }, sessionId).then(
      (r) => { tr.thenResult = r; done(); },
      (e) => { tr.thenError = (e as Error)?.message ?? String(e); tr.finished = true; clearTimeout(timer); done(); done(); },
    );
  });

  const evalR = async (code: string): Promise<{ ms: number; result?: unknown; output?: string; error?: string }> => {
    const t0 = performance.now();
    try {
      const r = await api.runtime.evaluateCode('r', code, undefined, sid);
      return { ms: Math.round(performance.now() - t0), result: r.result, output: r.output };
    } catch (e) {
      return { ms: Math.round(performance.now() - t0), error: (e as Error)?.message ?? String(e) };
    }
  };

  const ask = async (q: string): Promise<string> => {
    const r = await vscode.window.showQuickPick(['Sí', 'No', 'No sé'], { title: 'QDA PoC', placeHolder: q, ignoreFocusOut: true });
    return r ?? 'sin respuesta';
  };

  const truthy = (v: unknown) => v === true || (Array.isArray(v) && v[0] === true) || v === 'TRUE' || v === '[1] TRUE';

  await vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title: 'QDA PoC', cancellable: false }, async (prog) => {
    // P0 — entorno
    prog.report({ message: 'entorno' });
    const rv = await evalR('R.version.string');
    steps.push({
      id: 'P0', titulo: 'Entorno', resultado: 'informativo', datos: {
        positron: api.version, build: api.buildNumber, vscode: vscode.version, so: `${os.platform()} ${os.release()} ${os.arch()}`,
        sesion_r: rSession.runtimeMetadata.runtimeName, sesiones_activas: sessions.map((s) => s.runtimeMetadata.languageId),
        r_version: rv,
      },
    });

    // P1 — asignación silenciosa
    prog.report({ message: 'asignación silenciosa' });
    const p1 = await exec('qda_poc_segmentos <- data.frame(id = 1:3, texto = c("a", "b", "c")); invisible(NULL)', 'silent');
    const p1chk = await evalR('exists("qda_poc_segmentos", envir = globalenv()) && nrow(qda_poc_segmentos) == 3L');
    const p1consola = await ask('Prueba 1: ¿apareció algo nuevo en la consola de R (código o salida)?');
    const p1vars = await ask('¿Aparece qda_poc_segmentos en el panel Variables (puede tardar un segundo)?');
    steps.push({
      id: 'P1', titulo: 'executeCode silencioso asigna un objeto en la sesión', ms: p1.ms,
      resultado: truthy(p1chk.result) && p1consola === 'No' ? 'pasa' : 'falla',
      datos: { traza: p1, verificacion: p1chk, consola_mostro_algo: p1consola, panel_variables_lo_muestra: p1vars },
    });

    // P2 — historial
    const p2 = await ask('Prueba 2: haz clic en la consola de R y presiona flecha arriba. ¿Aparece el código qda_poc_segmentos <- ...?');
    steps.push({ id: 'P2', titulo: 'El código silencioso no queda en el historial', resultado: p2 === 'No' ? 'pasa' : p2 === 'Sí' ? 'falla' : 'informativo', datos: { aparece_en_historial: p2 } });

    // P3 — salida y mensajes
    prog.report({ message: 'salida en modo silencioso' });
    const p3 = await exec('print("qda-poc-salida"); message("qda-poc-mensaje"); invisible(NULL)', 'silent');
    const p3consola = await ask('Prueba 3: ¿se ve "qda-poc-salida" o "qda-poc-mensaje" en la consola?');
    steps.push({
      id: 'P3', titulo: 'La salida impresa en modo silencioso no aparece', ms: p3.ms,
      resultado: p3consola === 'No' ? 'pasa' : 'falla',
      datos: { traza: p3, consola_mostro_salida: p3consola },
    });

    // P4 — error
    prog.report({ message: 'error en modo silencioso' });
    const p4 = await exec('stop("qda-poc-error")', 'silent');
    const p4consola = await ask('Prueba 4: ¿se ve el error "qda-poc-error" en la consola?');
    steps.push({
      id: 'P4', titulo: 'Un error en modo silencioso se detecta y no ensucia la consola', ms: p4.ms,
      resultado: (p4.failed || p4.thenError) && p4consola === 'No' ? 'pasa' : 'falla',
      datos: { traza: p4, consola_mostro_error: p4consola },
    });

    // P5 — latencia
    prog.report({ message: 'latencia (20 llamadas)' });
    const lat: number[] = [];
    for (let i = 0; i < 20; i++) lat.push((await exec(`qda_poc_rev <- ${i}L`, 'silent')).ms);
    const evlat: number[] = [];
    for (let i = 0; i < 10; i++) evlat.push((await evalR(`${i}L`)).ms);
    steps.push({
      id: 'P5', titulo: 'Latencia de una llamada silenciosa mínima', ms: median(lat),
      resultado: median(lat) < 250 ? 'pasa' : 'falla',
      datos: { executeCode_ms: lat, executeCode_mediana: median(lat), executeCode_max: Math.max(...lat), evaluateCode_ms: evlat, evaluateCode_mediana: median(evlat) },
    });

    // P6 — objeto grande
    prog.report({ message: 'objeto de 20.000 filas' });
    const p6 = await exec(
      'qda_poc_segmentos <- data.frame(coding_guid = sprintf("%08d", 1:20000), source_name = sample(c("E01","E02","E03"), 20000, TRUE), '
      + 'code_name = sample(letters, 20000, TRUE), start = 1:20000, end = 1:20000 + 50L, text = strrep("palabra ", 8), stringsAsFactors = FALSE); invisible(NULL)',
      'silent');
    steps.push({ id: 'P6', titulo: 'Asignar una tabla de 20.000 segmentos', ms: p6.ms, resultado: p6.completed && p6.ms < 2000 ? 'pasa' : 'falla', datos: { traza: { ...p6, output: p6.output.slice(0, 3) } } });

    // P7 — sesión ocupada
    prog.report({ message: 'sesión ocupada' });
    const busy = exec('Sys.sleep(4)', 'non-interactive');
    await sleep(500);
    const p7 = await exec('qda_poc_rev <- -1L', 'silent');
    const p7eval = await (async () => {
      const t0 = performance.now();
      try {
        await api.runtime.evaluateCode('r', '1L', undefined, sid, 'reject' as positron.RuntimeBusyBehavior);
        return { rechazada: false, ms: Math.round(performance.now() - t0) };
      } catch (e) {
        return { rechazada: true, ms: Math.round(performance.now() - t0), error: (e as Error)?.message };
      }
    })();
    const b = await busy;
    steps.push({
      id: 'P7', titulo: 'Con la sesión ocupada, la llamada silenciosa espera en cola y no se pierde', ms: p7.ms,
      resultado: p7.completed || p7.finished ? 'pasa' : 'falla',
      datos: { traza_silenciosa: p7, sleep: b, evaluateCode_reject: p7eval, nota: 'ms ≈ 3500 indica que esperó a que terminara Sys.sleep(4)' },
    });

    // P8 — evaluateCode como alternativa
    prog.report({ message: 'evaluateCode' });
    const p8 = await evalR('assign("qda_poc_eval", 42L, envir = globalenv()); invisible(NULL)');
    const p8chk = await evalR('exists("qda_poc_eval", envir = globalenv())');
    const p8vars = await ask('Prueba 8: ¿aparece qda_poc_eval en el panel Variables (espera un segundo)?');
    steps.push({
      id: 'P8', titulo: 'evaluateCode asigna en el entorno global y refresca el panel Variables', ms: p8.ms,
      resultado: truthy(p8chk.result) && p8vars === 'Sí' ? 'pasa' : 'falla',
      datos: { llamada: p8, verificacion: p8chk, panel_variables_lo_muestra: p8vars },
    });

    // P9 — Rscript
    prog.report({ message: 'arranque de Rscript' });
    const rhome = await evalR('file.path(R.home("bin"), if (.Platform$OS.type == "windows") "Rscript.exe" else "Rscript")');
    const rscript = firstString(rhome.result) ?? 'Rscript';
    const bare: number[] = [];
    for (let i = 0; i < 3; i++) bare.push((await timeCmd(rscript, ['-e', 'invisible(0)'])).ms);
    const pk = await timeCmd(rscript, ['-e', 'cat(sapply(c("httpuv","RSQLite","DBI","jsonlite"), requireNamespace, quietly = TRUE))']);
    const libs = await timeCmd(rscript, ['-e', 'suppressMessages({library(httpuv); library(DBI); library(RSQLite); library(jsonlite)}); s <- startServer("127.0.0.1", randomPort(), list(call = function(req) list(status = 200L, headers = list(), body = "ok"))); stopServer(s)']);
    steps.push({
      id: 'P9', titulo: 'Tiempo de arranque de un proceso Rscript', ms: median(bare),
      resultado: 'informativo',
      datos: { rscript, vacio_ms: bare, paquetes_instalados_httpuv_RSQLite_DBI_jsonlite: pk.out.trim(), con_paquetes_y_servidor: libs },
    });

    // Limpieza
    await exec('suppressWarnings(rm(list = intersect(c("qda_poc_segmentos", "qda_poc_rev", "qda_poc_eval"), ls(globalenv())), envir = globalenv()))', 'silent');
  });

  sub.dispose();
  const informe = { fecha: new Date().toISOString(), pasos: steps, eventos_onDidExecuteCode: events };
  const dir = path.join(os.homedir(), 'qda-poc');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const jsonPath = path.join(dir, `informe-${stamp}.json`);
  const mdPath = path.join(dir, `informe-${stamp}.md`);
  fs.writeFileSync(jsonPath, JSON.stringify(informe, null, 2));
  fs.writeFileSync(mdPath, toMarkdown(informe, jsonPath));
  await vscode.window.showTextDocument(vscode.Uri.file(mdPath));
  vscode.window.showInformationMessage(`Informe guardado en ${mdPath}`);
}

function toMarkdown(inf: { fecha: string; pasos: Step[]; eventos_onDidExecuteCode: unknown[] }, jsonPath: string): string {
  const lines = [
    `# Prueba de concepto de executeCode silencioso`, '', `Fecha: ${inf.fecha}`, '',
    '| Paso | Qué se probó | Resultado | ms |', '| --- | --- | --- | --- |',
    ...inf.pasos.map((s) => `| ${s.id} | ${s.titulo} | ${s.resultado} | ${s.ms ?? ''} |`),
    '', `Eventos onDidExecuteCode recibidos: ${inf.eventos_onDidExecuteCode.length}`, '',
    `Detalle completo: ${jsonPath}`, '',
  ];
  for (const s of inf.pasos) lines.push(`## ${s.id}. ${s.titulo}`, '', '```json', JSON.stringify(s.datos, null, 2), '```', '');
  return lines.join('\n');
}

function timeCmd(cmd: string, args: string[]): Promise<{ ms: number; code: number | null; out: string; err: string }> {
  return new Promise((resolve) => {
    const t0 = performance.now();
    let out = ''; let err = '';
    let p;
    try { p = spawn(cmd, args, { windowsHide: true }); } catch (e) { resolve({ ms: -1, code: null, out: '', err: String(e) }); return; }
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => resolve({ ms: -1, code: null, out, err: String(e) }));
    p.on('close', (code) => resolve({ ms: Math.round(performance.now() - t0), code, out, err: err.slice(0, 500) }));
  });
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : NaN;
}

function sleep(ms: number) { return new Promise((r) => setTimeout(r, ms)); }

function firstString(v: unknown): string | undefined {
  if (typeof v === 'string') return v;
  if (Array.isArray(v) && typeof v[0] === 'string') return v[0];
  return undefined;
}

function shallow(e: unknown): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(e as object)) {
    out[k] = typeof v === 'string' ? v.slice(0, 200) : (typeof v === 'object' ? JSON.parse(JSON.stringify(v ?? null)) : v);
  }
  return out;
}
