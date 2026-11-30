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

/**
 * Contrato 0.2. Mientras el contrato activo siga en 0.1, está en
 * contract/0.2/; cuando el núcleo lo active, es el mismo archivo activo.
 */
export const contract02Path = () => {
  const frozen = path.join(repoRoot(), 'contract', '0.2', 'qda-rpc.openrpc.json');
  return fs.existsSync(frozen) ? frozen : contractPath();
};
export const loadContract02 = () => {
  const c = JSON.parse(fs.readFileSync(contract02Path(), 'utf8'));
  if (!String(c.info.version).startsWith('0.2')) throw new Error(`Se esperaba el contrato 0.2 y encontré ${c.info.version}.`);
  return c;
};
