import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * Raíz del repositorio: la primera carpeta hacia arriba que tenga contract/ y
 * referencia/. QDA_REPO_ROOT la reemplaza (útil mientras esas carpetas vivan
 * en otra rama).
 */
export function repoRoot(): string {
  if (process.env.QDA_REPO_ROOT) return path.resolve(process.env.QDA_REPO_ROOT);
  for (let d = __dirname; ; d = path.dirname(d)) {
    if (fs.existsSync(path.join(d, 'contract', 'qda-rpc.openrpc.json')) && fs.existsSync(path.join(d, 'referencia'))) return d;
    if (path.dirname(d) === d) throw new Error('No encuentro contract/ ni referencia/; define QDA_REPO_ROOT.');
  }
}

export const referenceDir = () => path.join(repoRoot(), 'referencia');
export const contractPath = () => path.join(repoRoot(), 'contract', 'qda-rpc.openrpc.json');
export const loadContract = () => JSON.parse(fs.readFileSync(contractPath(), 'utf8'));
