#!/bin/bash
# Instala os três executores, SEM registrar e SEM ligar. Rodar como root, só no Linux ci-iafest.
# Nada que um teste possa alterar é executado como root: o pacote conferido e as dependências ficam em pasta só do root.
set -euo pipefail
VERSAO=2.339.1
SHA=54f810059f43463d2caf9d57fec2fc04fab8f57fd207c6d77be57ff7f07ba11f
URL="https://github.com/actions/runner/releases/download/v$VERSAO/actions-runner-linux-x64-$VERSAO.tar.gz"
[ "$(id -u)" = 0 ] && [ "${WSL_DISTRO_NAME:-}" = ci-iafest ] || { echo "recusado: rode como root no ci-iafest"; exit 1; }
id -u ci-r1 ci-r2 ci-r3 >/dev/null 2>&1 && [ -x /usr/lib/postgresql/18/bin/postgres ] && [ -d /run/systemd/system ] \
  || { echo "recusado: rode antes o preparar.sh e reinicie o ci-iafest"; exit 1; }
aqui=$(cd "$(dirname "$0")" && pwd)
umask 077
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
curl -fsSL -o "$tmp/pacote.tar.gz" "$URL"
echo "$SHA  $tmp/pacote.tar.gz" | sha256sum -c - >/dev/null || { echo "recusado: pacote diferente do oficial"; exit 1; }
mkdir "$tmp/x"; tar -xzf "$tmp/pacote.tar.gz" -C "$tmp/x" --no-same-owner
"$tmp/x/bin/installdependencies.sh" >/dev/null
install -d -o root -g root -m 700 /etc/ci-runner /opt/ci-runner
install -o root -g root -m 600 "$tmp/pacote.tar.gz" /opt/ci-runner/pacote.tar.gz
for i in 1 2 3; do echo "KIDMAIS_CI_PORTA=$((55597 + i))" > "/etc/ci-runner/$i.env"; done
install -m 644 "$aqui/ci-runner@.service" "$aqui/ci-conferir@.service" "$aqui/cirunner.slice" /etc/systemd/system/
install -m 755 "$aqui/registrar.sh" /usr/local/sbin/ci-registrar
install -m 755 "$aqui/conferir.sh" /usr/local/sbin/ci-conferir
systemctl daemon-reload
echo "instalado; falta registrar com ci-registrar"
