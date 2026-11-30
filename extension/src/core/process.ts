/**
 * Ciclo de vida del proceso R dedicado (ítem X2, primera versión).
 *
 * Lanza `Rscript -e "codifica::qda_serve()"` con QDA_TOKEN en el entorno, espera
 * la línea {"event":"qda-ready",...} en la salida estándar y devuelve la
 * dirección del servidor. El proceso se cierra con `stop()` o al salir.
 */
import { ChildProcess, spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { PROTOCOL_VERSION, SUPPORTED_PROTOCOLS } from '../rpc/types';

export interface CoreHandle {
  url: string;
  token: string;
  pid: number;
  packageVersion: string;
  child: ChildProcess;
  stop(): void;
}

export class CoreStartError extends Error {
  constructor(message: string, readonly stderr = '') { super(message); }
}

/**
 * Escapa una cadena como literal de R entre comillas simples. Se evitan las
 * dobles porque en Windows `Rscript -e` las reinterpreta al pasar por la línea
 * de comandos.
 */
export function rString(s: string): string {
  return `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
}

/**
 * Busca Rscript: el ajuste del usuario, el que acompaña al R que usa Positron,
 * el PATH, y en Windows la instalación más reciente en Program Files.
 */
export function findRscript(configured?: string, rBinaryHint?: string): string | undefined {
  const exe = process.platform === 'win32' ? 'Rscript.exe' : 'Rscript';
  const candidates: string[] = [];
  if (configured) candidates.push(configured);
  if (rBinaryHint) candidates.push(path.join(path.dirname(rBinaryHint), exe));
  for (const c of candidates) if (fs.existsSync(c)) return c;
  const probe = spawnSync(exe, ['--version'], { windowsHide: true });
  if (!probe.error) return exe;
  if (process.platform === 'win32') {
    for (const base of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]) {
      if (!base) continue;
      const rdir = path.join(base, 'R');
      if (!fs.existsSync(rdir)) continue;
      const versions = fs.readdirSync(rdir).filter((d) => /^R-\d/.test(d)).sort(compareVersions).reverse();
      for (const v of versions) {
        const p = path.join(rdir, v, 'bin', exe);
        if (fs.existsSync(p)) return p;
      }
    }
  }
  return undefined;
}

function compareVersions(a: string, b: string): number {
  const pa = a.replace(/^R-/, '').split('.').map(Number);
  const pb = b.replace(/^R-/, '').split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d;
  }
  return 0;
}

/** Corre un trozo de R hasta el final y devuelve la salida; lanza si falla. */
export function runR(rscript: string, code: string, timeoutMs = 120_000): Promise<string> {
  return new Promise((resolve, reject) => {
    const p = spawn(rscript, ['-e', code], { windowsHide: true });
    let out = ''; let err = '';
    const timer = setTimeout(() => { p.kill(); reject(new CoreStartError('R tardó demasiado.', err)); }, timeoutMs);
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('error', (e) => { clearTimeout(timer); reject(new CoreStartError(`No se pudo ejecutar ${rscript}: ${e.message}`)); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve(out); else reject(new CoreStartError(lastLines(err) || `R terminó con código ${code}.`, err));
    });
  });
}

export function startCore(rscript: string, opts: { timeoutMs?: number; onExit?: (code: number | null, stderr: string) => void } = {}): Promise<CoreHandle> {
  const token = randomBytes(24).toString('hex');
  return new Promise((resolve, reject) => {
    const child = spawn(rscript, ['-e', 'codifica::qda_serve()'], {
      env: { ...process.env, QDA_TOKEN: token },
      windowsHide: true,
    });
    let buf = '';
    let stderr = '';
    let ready = false;
    const timer = setTimeout(() => {
      if (ready) return;
      killTree(child);
      reject(new CoreStartError('El núcleo R no avisó que estaba listo a tiempo.', stderr));
    }, opts.timeoutMs ?? 60_000);

    child.stderr.on('data', (d) => { stderr += d; if (stderr.length > 20_000) stderr = stderr.slice(-10_000); });
    child.stdout.on('data', (d) => {
      if (ready) return;
      buf += d;
      let nl: number;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        let msg: any;
        try { msg = JSON.parse(line); } catch { continue; }
        if (msg?.event !== 'qda-ready') continue;
        ready = true;
        clearTimeout(timer);
        const majorMinor = String(msg.protocol).split('.').slice(0, 2).join('.');
        if (!SUPPORTED_PROTOCOLS.includes(majorMinor)) {
          killTree(child);
          reject(new CoreStartError(`El núcleo habla el protocolo ${msg.protocol} y la extensión entiende ${SUPPORTED_PROTOCOLS.join(' y ')} (hasta ${PROTOCOL_VERSION}). Actualiza el paquete codifica o la extensión.`));
          return;
        }
        resolve({
          url: `http://127.0.0.1:${msg.port}`,
          token,
          pid: msg.pid,
          packageVersion: msg.package_version ?? '?',
          child,
          stop: () => { if (child.exitCode === null) killTree(child); },
        });
        return;
      }
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      if (!ready) reject(new CoreStartError(`No se pudo ejecutar ${rscript}: ${e.message}`));
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (!ready) {
        const hint = /there is no package called|no hay paquete/i.test(stderr)
          ? 'El paquete codifica no está instalado en este R.'
          : lastLines(stderr) || `R terminó con código ${code} antes de estar listo.`;
        reject(new CoreStartError(hint, stderr));
      } else opts.onExit?.(code, stderr);
    });
  });
}

/**
 * Cierra el proceso y sus hijos. En Windows, Rscript.exe lanza Rterm.exe como
 * proceso aparte, y matar solo Rscript deja el núcleo vivo (y el puerto
 * abierto); taskkill /T cierra el árbol completo.
 */
export function killTree(child: ChildProcess): void {
  if (process.platform === 'win32' && child.pid) {
    const r = spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true });
    if (!r.error && r.status === 0) return;
  }
  child.kill();
}

function lastLines(s: string, n = 4): string {
  return s.trim().split(/\r?\n/).slice(-n).join('\n');
}
