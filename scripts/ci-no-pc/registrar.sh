#!/bin/bash
# Felipe roda e cola o código que o GitHub mostra (vale 1 h). O código não aparece na tela nem fica gravado.
# Cada executor é registrado numa pasta nova, aberta do pacote conferido, com todos os serviços parados.
set -euo pipefail
[ "$(id -u)" = 0 ] && [ "${WSL_DISTRO_NAME:-}" = ci-iafest ] || { echo "recusado: rode como root no ci-iafest"; exit 1; }
[ -f /opt/ci-runner/pacote.tar.gz ] || { echo "recusado: rode antes o instalar.sh"; exit 1; }
[ -t 0 ] || { echo "recusado: abra o PowerShell e rode o comando lá"; exit 1; }
cd /
systemctl stop ci-runner@1 ci-runner@2 ci-runner@3
for i in 1 2 3; do /usr/local/sbin/ci-conferir "$i"; done
read -rsp "Cole o código do GitHub e aperte Enter: " codigo; echo
[ -n "$codigo" ] || { echo "nenhum código"; exit 1; }
for i in 1 2 3; do
  u=ci-r$i; casa=/home/$u
  [ ! -e "$casa/runner/.runner" ] || { echo "executor $i já registrado"; continue; }
  # Sem processo antigo do usuário e com a pasta dele refeita, nada deixado por um teste encontra o código.
  pkill -KILL -u "$u" || true
  rm -rf "$casa"; install -d -o "$u" -g "$u" -m 700 "$casa" "$casa/runner"
  tar -xzf - -C "$casa/runner" --no-same-owner < /opt/ci-runner/pacote.tar.gz
  cp "$casa/runner/bin/runsvc.sh" "$casa/runner/runsvc.sh"; chmod 755 "$casa/runner/runsvc.sh"; chown -R "$u:$u" "$casa/runner"
  (cd "$casa/runner" && ACTIONS_RUNNER_INPUT_TOKEN="$codigo" runuser -u "$u" --preserve-environment -- env HOME="$casa" ./config.sh --unattended \
    --url https://github.com/felipemenegaz-debug/kidmais-manager --name "pc-$i" --labels ci-iafest --no-default-labels)
done
unset codigo
systemctl enable -q ci-runner@1 ci-runner@2 ci-runner@3
systemctl start ci-runner@1 ci-runner@2 ci-runner@3
sleep 10
for i in 1 2 3; do
  systemctl is-active --quiet "ci-runner@$i" || { echo "o executor $i não ficou ligado: journalctl -u ci-runner@$i"; exit 1; }
done
echo "os três executores estão ligados"
