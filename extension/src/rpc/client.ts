import { ErrorData, MethodName, Methods, NOT_IMPLEMENTED } from './types';

/** Error devuelto por el núcleo (o por el transporte). */
export class QdaError extends Error {
  constructor(
    /** Código del contrato (E_NOT_FOUND, ...) o E_TRANSPORT / E_PROTOCOL para fallas locales. */
    readonly code: string,
    message: string,
    readonly rpcCode?: number,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'QdaError';
  }
}

export interface ClientOptions {
  /** Por ejemplo http://127.0.0.1:7123 */
  baseUrl: string;
  token: string;
  /** Milisegundos antes de abandonar una petición. */
  timeoutMs?: number;
}

/**
 * Cliente JSON-RPC 2.0 sobre HTTP local: POST /rpc con la clave en la
 * cabecera Authorization. Los parámetros van por nombre.
 */
export class QdaClient {
  private nextId = 1;
  /** Última revisión vista en cualquier respuesta. */
  revision = -1;
  private readonly listeners = new Set<(method: MethodName, revision: number) => void>();

  constructor(private readonly opts: ClientOptions) {}

  get baseUrl(): string { return this.opts.baseUrl; }

  /** Avisa cada vez que una respuesta trae una revisión mayor que la anterior. */
  onRevision(fn: (method: MethodName, revision: number) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  async call<M extends MethodName>(method: M, params: Methods[M]['params']): Promise<Methods[M]['result']> {
    const id = this.nextId++;
    const body = JSON.stringify({ jsonrpc: '2.0', id, method, params });
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), this.opts.timeoutMs ?? 30_000);
    let res: Response;
    try {
      res = await fetch(`${this.opts.baseUrl}/rpc`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          Authorization: `Bearer ${this.opts.token}`,
        },
        body,
        signal: ctrl.signal,
      });
    } catch (e) {
      throw new QdaError('E_TRANSPORT', `No se pudo hablar con el núcleo: ${(e as Error).message}`);
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 401 || res.status === 403) {
      throw new QdaError('E_TRANSPORT', 'El núcleo rechazó la clave de acceso.');
    }
    let msg: any;
    try {
      msg = await res.json();
    } catch {
      throw new QdaError('E_PROTOCOL', `Respuesta no JSON (HTTP ${res.status}).`);
    }
    if (msg?.jsonrpc !== '2.0' || msg.id !== id) {
      throw new QdaError('E_PROTOCOL', 'Respuesta JSON-RPC mal formada.');
    }
    if (msg.error) {
      if (msg.error.code === -32601) {
        throw new QdaError(NOT_IMPLEMENTED, 'Función aún no disponible en esta versión del núcleo. Actualiza el paquete codifica para usarla.', -32601, { method });
      }
      const data = msg.error.data as ErrorData | undefined;
      throw new QdaError(data?.code ?? msg.error.message ?? 'E_INTERNAL', data?.message ?? msg.error.message, msg.error.code, data?.details);
    }
    const result = msg.result as Methods[M]['result'];
    // Abrir o crear un proyecto reinicia la cuenta: es otra serie de revisiones.
    if (method === 'project.open' || method === 'project.create') this.revision = -1;
    if (typeof result?.revision === 'number' && result.revision > this.revision) {
      this.revision = result.revision;
      for (const fn of this.listeners) fn(method, result.revision);
    }
    return result;
  }
}
