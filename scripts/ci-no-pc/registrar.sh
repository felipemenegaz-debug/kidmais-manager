#!/bin/bash
# Felipe roda e cola o código que o GitHub mostra (vale 1 h). O código não aparece na tela nem fica gravado.
set -euo pipefail
[ "$(id -u)" = 0 ] && [ "${WSL_DISTRO_NAME:-}" = ci-iafest ] || { echo "recusado: rode como root no ci-iafest"; exit 1; }
[ -x /home/ci/r1/config.sh ] || { echo "recusado: rode antes o instalar.sh"; exit 1; }
[ -t 0 ] || { echo "recusado: abra o PowerShell e rode o comando lá"; exit 1; }
read -rsp "Cole o código do GitHub e aperte Enter: " ACTIONS_RUNNER_INPUT_TOKEN; echo
[ -n "$ACTIONS_RUNNER_INPUT_TOKEN" ] || { echo "nenhum código"; exit 1; }
export ACTIONS_RUNNER_INPUT_TOKEN
for i in 1 2 3; do
  if [ ! -e "/home/ci/r$i/.runner" ]; then
    (cd "/home/ci/r$i" && runuser -u ci --preserve-environment -- env HOME="/home/ci/r$i/casa" ./config.sh --unattended \
      --url https://github.com/felipemenegaz-debug/kidmais-manager --name "pc-$i" --labels ci-iafest --no-default-labels)
  fi
  systemctl enable -q --now "ci-runner@$i"
done
unset ACTIONS_RUNNER_INPUT_TOKEN
systemctl is-active ci-runner@1 ci-runner@2 ci-runner@3
