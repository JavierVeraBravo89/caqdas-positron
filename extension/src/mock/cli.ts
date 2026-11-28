/**
 * Arranca el núcleo simulado desde la terminal:
 *
 *   npm run mock -- [--port 7123] [--token abc] [--latency 50] [--referencia ../referencia]
 *
 * Imprime una línea JSON con url, puerto y clave, y queda escuchando.
 */
import { findReferenceDir, loadReference } from './reference';
import { startMockServer } from './server';
import { MockProject } from './store';

async function main() {
  const args = process.argv.slice(2);
  const opt = (name: string) => {
    const i = args.indexOf(`--${name}`);
    return i >= 0 ? args[i + 1] : undefined;
  };
  const project = new MockProject();
  const ref = opt('referencia') ?? findReferenceDir();
  if (ref) project.registerOpenable(ref, (p) => loadReference(p, ref));
  if (ref && !args.includes('--sin-abrir')) loadReference(project, ref);
  const srv = await startMockServer({
    project,
    port: opt('port') ? Number(opt('port')) : undefined,
    token: opt('token'),
    latencyMs: opt('latency') ? Number(opt('latency')) : 0,
  });
  process.stdout.write(JSON.stringify({ url: srv.url, port: srv.port, token: srv.token, referencia: ref ?? null }) + '\n');
}

main().catch((e) => { console.error(e); process.exit(1); });
