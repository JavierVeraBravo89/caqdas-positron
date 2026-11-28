/// <reference types="@posit-dev/positron" />
/**
 * Único punto de la extensión que usa la API de Positron.
 *
 * Tras cada escritura, la extensión pide a la sesión de R activa que ejecute
 * `qda_sync()`, que asigna el objeto `segmentos` solo si cambió la revisión.
 * Si la API no existe (VS Code u otro editor), o falla, se muestra un botón en
 * la barra de estado y el resto de la extensión sigue igual: este módulo es
 * prescindible.
 *
 * No se importa nada de @posit-dev/positron en tiempo de ejecución; solo sus
 * tipos. La API se obtiene de `acquirePositronApi`, que Positron define como
 * global en el proceso de extensiones.
 */
import * as vscode from 'vscode';
import type * as positron from 'positron';

type PositronApi = typeof positron;

export type SyncMode = 'executeCode-silent' | 'evaluateCode' | 'manual';

export type SyncOutcome =
  | { kind: 'ok'; ms: number }
  | { kind: 'unavailable'; reason: string }
  | { kind: 'failed'; reason: string };

function acquire(): PositronApi | undefined {
  const g = globalThis as { acquirePositronApi?: () => PositronApi };
  try { return typeof g.acquirePositronApi === 'function' ? g.acquirePositronApi() : undefined; } catch { return undefined; }
}

export class SessionSync implements vscode.Disposable {
  private readonly api = acquire();
  private readonly button: vscode.StatusBarItem;
  /** Código R que refresca la sesión. Lo fija quien conoce el proyecto abierto; sin código no se sincroniza. */
  code: string | undefined;

  constructor() {
    this.button = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
    this.button.command = 'qda.syncSession';
    this.button.text = '$(sync) segmentos';
    this.button.tooltip = 'Actualizar el objeto segmentos en la consola de R';
  }

  get available(): boolean { return !!this.api; }

  private mode(): SyncMode {
    return vscode.workspace.getConfiguration('qda').get<SyncMode>('sessionSync.mode', 'executeCode-silent');
  }

  /** Llamar después de cada escritura. No lanza nunca. */
  async afterWrite(): Promise<SyncOutcome> {
    if (!this.code) return { kind: 'unavailable', reason: 'proyecto sin archivo (simulador)' };
    if (this.mode() === 'manual' || !this.api) {
      this.button.show();
      return { kind: 'unavailable', reason: this.api ? 'modo manual' : 'API de Positron ausente' };
    }
    const r = await this.run(this.mode());
    if (r.kind !== 'ok') this.button.show(); else this.button.hide();
    return r;
  }

  /**
   * Ejecuta código a la vista del usuario en la consola de R («Ver código R»
   * → «Ejecutar»). Sin la API de Positron, lo copia al portapapeles.
   */
  async runVisible(code: string): Promise<'ran' | 'copied'> {
    if (!this.api) {
      await vscode.env.clipboard.writeText(code);
      vscode.window.showInformationMessage('Copié el código al portapapeles; pégalo en tu consola de R.');
      return 'copied';
    }
    await this.api.runtime.executeCode('r', code, true);
    return 'ran';
  }

  /** El botón de la barra de estado: ejecuta a la vista del usuario. */
  async manual(): Promise<SyncOutcome> {
    if (!this.code) {
      vscode.window.showInformationMessage('Este proyecto no tiene archivo .qda (es el simulador): no hay segmentos que llevar a R.');
      return { kind: 'unavailable', reason: 'sin proyecto' };
    }
    if (!this.api) {
      await vscode.env.clipboard.writeText(this.code);
      vscode.window.showInformationMessage('Copié el código de actualización al portapapeles; pégalo en tu consola de R.');
      return { kind: 'unavailable', reason: 'API de Positron ausente' };
    }
    const t0 = Date.now();
    try {
      await this.api.runtime.executeCode('r', this.code, true);
      this.button.hide();
      return { kind: 'ok', ms: Date.now() - t0 };
    } catch (e) {
      return { kind: 'failed', reason: (e as Error).message };
    }
  }

  private async run(mode: SyncMode): Promise<SyncOutcome> {
    const api = this.api!;
    const t0 = Date.now();
    try {
      // No arrancar una sesión de R solo para esto.
      const sessions = await api.runtime.getActiveSessions();
      if (!sessions.some((s) => s.runtimeMetadata.languageId === 'r')) {
        return { kind: 'unavailable', reason: 'sin sesión de R' };
      }
      if (mode === 'evaluateCode') {
        await api.runtime.evaluateCode('r', this.code!);
      } else {
        await new Promise<void>((resolve, reject) => {
          api.runtime.executeCode(
            'r', this.code!, false, true,
            'silent' as positron.RuntimeCodeExecutionMode,
            'continue' as positron.RuntimeErrorBehavior,
            { onFailed: (e) => reject(e), onFinished: () => resolve() },
          ).then(undefined, reject);
        });
      }
      return { kind: 'ok', ms: Date.now() - t0 };
    } catch (e) {
      return { kind: 'failed', reason: (e as Error)?.message ?? String(e) };
    }
  }

  hide(): void { this.button.hide(); }

  /** Ruta del ejecutable de R que usa Positron, para encontrar Rscript a su lado. */
  async rBinaryPath(): Promise<string | undefined> {
    if (!this.api) return undefined;
    try {
      const fg = await this.api.runtime.getForegroundSession();
      if (fg?.runtimeMetadata.languageId === 'r') return fg.runtimeMetadata.runtimePath;
      const rt = (await this.api.runtime.getRegisteredRuntimes()).find((r) => r.languageId === 'r');
      return rt?.runtimePath;
    } catch { return undefined; }
  }

  dispose(): void { this.button.dispose(); }
}
