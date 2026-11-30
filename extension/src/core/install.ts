/**
 * Instalación del paquete R `codifica` desde la extensión (fase 3).
 *
 * El .vsix trae el tarball fuente del paquete en `r-pkg/`, con un
 * `manifest.json` que dice su versión y sus dependencias (lo escribe
 * `scripts/copiar-nucleo.js` al empaquetar). El paquete es R puro, así que se
 * instala desde la fuente sin compiladores, también en Windows; sus
 * dependencias se bajan de CRAN como binarios cuando el sistema los ofrece.
 * Todo va a la biblioteca personal del usuario (R_LIBS_USER), que no pide
 * permisos de administrador.
 */
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { CoreStartError, killTree, rString } from './process';

export interface BundledCore {
  /** Ruta absoluta del tarball dentro de la extensión. */
  tarball: string;
  version: string;
  /** Paquetes de Imports del DESCRIPTION, sin los que vienen con R. */
  imports: string[];
}

export type CoreStatus =
  | { state: 'missing' }
  | { state: 'outdated'; installed: string }
  | { state: 'ok'; installed: string }
  | { state: 'newer'; installed: string };

/** Lee `r-pkg/manifest.json` de la extensión; undefined si el .vsix no trae el núcleo. */
export function bundledCore(extensionPath: string): BundledCore | undefined {
  const dir = path.join(extensionPath, 'r-pkg');
  const manifest = path.join(dir, 'manifest.json');
  if (!fs.existsSync(manifest)) return undefined;
  const m = JSON.parse(fs.readFileSync(manifest, 'utf8'));
  const tarball = path.join(dir, m.file);
  if (!fs.existsSync(tarball)) return undefined;
  return { tarball, version: String(m.version), imports: (m.imports ?? []).map(String) };
}

/** Compara versiones de R (1.2.3, 1.2.3.9000, 1.2-3). */
export function compareRVersions(a: string, b: string): number {
  const pa = a.split(/[.-]/).map(Number);
  const pb = b.split(/[.-]/).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return Math.sign(d);
  }
  return 0;
}

export function coreStatus(installed: string | undefined, bundled: string): CoreStatus {
  if (!installed) return { state: 'missing' };
  const c = compareRVersions(installed, bundled);
  if (c < 0) return { state: 'outdated', installed };
  if (c > 0) return { state: 'newer', installed };
  return { state: 'ok', installed };
}

/** Versión de codifica instalada en ese R, o undefined si no está. */
export async function installedCoreVersion(rscript: string): Promise<string | undefined> {
  const out = await runRScript(rscript, 'v <- tryCatch(as.character(utils::packageVersion("codifica")), error = function(e) ""); cat("QDA_VERSION=", v, "\\n", sep = "")', 60_000);
  const m = /QDA_VERSION=(\S*)/.exec(out);
  return m && m[1] ? m[1] : undefined;
}

/**
 * Código R que instala las dependencias que falten (desde CRAN) y luego el
 * tarball, en la biblioteca personal. Termina con error si algo no quedó.
 */
export function installCode(core: BundledCore): string {
  const deps = core.imports.map(rString).join(', ');
  const tarball = rString(core.tarball.replace(/\\/g, '/'));
  return [
    'lib <- Sys.getenv("R_LIBS_USER")',
    'if (!nzchar(lib)) lib <- file.path(path.expand("~"), "R", "library")',
    'dir.create(lib, recursive = TRUE, showWarnings = FALSE)',
    '.libPaths(c(lib, .libPaths()))',
    'repos <- getOption("repos")',
    'if (is.null(repos) || !length(repos) || any(repos == "@CRAN@")) repos <- c(CRAN = "https://cloud.r-project.org")',
    `deps <- c(${deps})`,
    'falta <- deps[!vapply(deps, requireNamespace, logical(1), quietly = TRUE)]',
    'if (length(falta)) { message("Instalando dependencias: ", paste(falta, collapse = ", ")); utils::install.packages(falta, lib = lib, repos = repos) }',
    'falta <- deps[!vapply(deps, requireNamespace, logical(1), quietly = TRUE)]',
    'if (length(falta)) stop("No se pudieron instalar: ", paste(falta, collapse = ", "))',
    `utils::install.packages(${tarball}, lib = lib, repos = NULL, type = "source")`,
    'v <- tryCatch(as.character(utils::packageVersion("codifica", lib.loc = lib)), error = function(e) "")',
    `if (v != ${rString(core.version)}) stop("codifica no quedó instalado (versión encontrada: ", v, ")")`,
    'cat("QDA_INSTALLED=", v, "\\n", sep = "")',
  ].join('\n');
}

/** Instala; devuelve la salida de R para el registro. Puede tardar varios minutos la primera vez. */
export function installCore(rscript: string, core: BundledCore, onOutput?: (chunk: string) => void): Promise<string> {
  return runRScript(rscript, installCode(core), 15 * 60_000, onOutput);
}

/**
 * Corre código R guardado en un archivo temporal (`Rscript archivo.R`). Evita
 * pasar varias líneas y comillas por la línea de comandos, que en Windows se
 * reinterpretan. Devuelve stdout y stderr juntos.
 */
export function runRScript(rscript: string, code: string, timeoutMs: number, onOutput?: (chunk: string) => void): Promise<string> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qda-r-'));
  const file = path.join(dir, 'script.R');
  fs.writeFileSync(file, code, 'utf8');
  return new Promise((resolve, reject) => {
    const p = spawn(rscript, [file], { windowsHide: true });
    let all = '';
    const take = (d: Buffer) => { const s = d.toString(); all += s; onOutput?.(s); };
    const done = () => fs.rmSync(dir, { recursive: true, force: true });
    const timer = setTimeout(() => { killTree(p); }, timeoutMs);
    p.stdout.on('data', take);
    p.stderr.on('data', take);
    p.on('error', (e) => { clearTimeout(timer); done(); reject(new CoreStartError(`No se pudo ejecutar ${rscript}: ${e.message}`)); });
    p.on('close', (code) => {
      clearTimeout(timer); done();
      if (code === 0) resolve(all);
      else reject(new CoreStartError(code === null ? 'R tardó demasiado y se detuvo.' : `R terminó con código ${code}.`, all));
    });
  });
}
