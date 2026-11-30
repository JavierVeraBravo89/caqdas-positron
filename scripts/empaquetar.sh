#!/usr/bin/env bash
# Construye los dos instalables en dist/:
#   caqdas_<versión>.tar.gz           paquete R (fuente)
#   caqdas-positron-<versión>.vsix    extensión, con el paquete R adentro
#   SHA256SUMS                        sumas de verificación
#
# Uso: scripts/empaquetar.sh [--sin-check]
# Necesita R (con las dependencias del paquete), Node 22 y npm.
#
# Las fechas internas se fijan con SOURCE_DATE_EPOCH (la del último commit), y
# el tarball se rearma con orden y dueños fijos, para que dos builds del mismo
# commit den los mismos bytes.
set -euo pipefail

raiz="$(cd "$(dirname "$0")/.." && pwd)"
cd "$raiz"
check=1
[[ "${1:-}" == "--sin-check" ]] && check=0

node scripts/version.js --check
version="$(node -p "require('./extension/package.json').version")"
export SOURCE_DATE_EPOCH="${SOURCE_DATE_EPOCH:-$(git log -1 --format=%ct 2>/dev/null || date +%s)}"
export LC_ALL="${LC_ALL:-C.UTF-8}" TZ=UTC

dist="$raiz/dist"
rm -rf "$dist"
mkdir -p "$dist"
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

echo "== Paquete R $version"
(cd "$tmp" && R CMD build --no-manual "$raiz/r")
tarball="caqdas_${version}.tar.gz"
# R CMD build escribe la fecha de hoy en «Packaged:» y en las fechas de los
# archivos; se fijan a SOURCE_DATE_EPOCH y se rearma el tar de forma estable.
mkdir "$tmp/x"
tar -xzf "$tmp/$tarball" -C "$tmp/x"
fecha="$(date -u -d "@$SOURCE_DATE_EPOCH" '+%Y-%m-%d %H:%M:%S UTC')"
sed -i "s/^Packaged: .*/Packaged: $fecha; caqdas/" "$tmp/x/caqdas/DESCRIPTION"
tar --sort=name --owner=0 --group=0 --numeric-owner --mtime="@$SOURCE_DATE_EPOCH" \
    --format=ustar -C "$tmp/x" -cf - caqdas | gzip -9n > "$dist/$tarball"

if [[ $check == 1 ]]; then
  echo "== R CMD check"
  (cd "$tmp" && _R_CHECK_FORCE_SUGGESTS_=false _R_CHECK_SYSTEM_CLOCK_=0 R CMD check --no-manual --as-cran "$dist/$tarball")
fi

echo "== Extensión $version"
cd "$raiz/extension"
[[ -d node_modules ]] || npm ci
npm run build
node scripts/copiar-referencia.js
QDA_REQUIRE_CORE=1 node scripts/copiar-nucleo.js
# vsce guarda en el .vsix la fecha de cada archivo; se fijan todas.
find . -path ./node_modules -prune -o -exec touch -h -d "@$SOURCE_DATE_EPOCH" {} +
npx --no-install vsce package --no-dependencies
mv "caqdas-positron-${version}.vsix" "$dist/"

cd "$dist"
sha256sum "$tarball" "caqdas-positron-${version}.vsix" > SHA256SUMS
cat SHA256SUMS
echo "Listo: $dist"
