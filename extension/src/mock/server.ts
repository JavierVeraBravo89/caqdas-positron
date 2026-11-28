/**
 * Servidor HTTP del núcleo simulado: el mismo transporte que el servidor R
 * (POST /rpc, JSON-RPC 2.0, clave Bearer, solo 127.0.0.1).
 */
import * as http from 'node:http';
import { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { ALL_METHODS, ERROR_CODES, MethodName } from '../rpc/types';
import { MockProject, RpcFailure } from './store';

export interface MockServer {
  url: string;
  port: number;
  token: string;
  project: MockProject;
  /** Milisegundos de espera artificial por petición, para probar la interfaz con latencia. */
  latencyMs: number;
  close(): Promise<void>;
}

export async function startMockServer(opts: { project?: MockProject; port?: number; token?: string; latencyMs?: number; contract?: object } = {}): Promise<MockServer> {
  const contractDoc = opts.contract;
  const project = opts.project ?? new MockProject();
  const token = opts.token ?? randomBytes(24).toString('hex');
  const state = { latencyMs: opts.latencyMs ?? 0 };

  const server = http.createServer((req, res) => {
    const reply = (status: number, body: unknown) => {
      const s = JSON.stringify(body);
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(s) });
      res.end(s);
    };
    if (req.method !== 'POST' || req.url !== '/rpc') return reply(404, { error: 'POST /rpc' });
    if (req.headers.authorization !== `Bearer ${token}`) return reply(401, { error: 'clave inválida' });
    const chunks: Buffer[] = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      let msg: any;
      try { msg = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch {
        return reply(200, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
      }
      const id = msg?.id ?? null;
      // Notificación (sin id): 202 sin cuerpo, como el núcleo R.
      const isNotification = msg && typeof msg === 'object' && !Array.isArray(msg) && !('id' in msg);
      const respond = () => {
        if (msg?.method === 'rpc.discover' && contractDoc) {
          return reply(200, { jsonrpc: '2.0', id, result: contractDoc });
        }
        if (msg?.jsonrpc !== '2.0' || typeof msg.method !== 'string') {
          return reply(200, { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid Request' } });
        }
        if (!ALL_METHODS.includes(msg.method) || project.disabled.has(msg.method)) {
          return reply(200, { jsonrpc: '2.0', id, error: { code: -32601, message: 'Method not found' } });
        }
        try {
          const result = project.handle(msg.method as MethodName, msg.params);
          if (isNotification) { res.writeHead(202); res.end(); return; }
          reply(200, { jsonrpc: '2.0', id, result });
        } catch (e) {
          const f = e instanceof RpcFailure ? e : new RpcFailure('E_INTERNAL', (e as Error).message);
          const data: any = { code: f.code, message: f.message };
          if (f.details) data.details = f.details;
          if (isNotification) { res.writeHead(202); res.end(); return; }
          reply(200, { jsonrpc: '2.0', id, error: { code: ERROR_CODES[f.code], message: f.code, data } });
        }
      };
      if (state.latencyMs > 0) setTimeout(respond, state.latencyMs); else respond();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(opts.port ?? 0, '127.0.0.1', () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    port,
    token,
    project,
    get latencyMs() { return state.latencyMs; },
    set latencyMs(v: number) { state.latencyMs = v; },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
