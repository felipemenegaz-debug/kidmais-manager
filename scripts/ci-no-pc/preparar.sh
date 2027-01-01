#!/bin/bash
# Prepara o Linux ci-iafest (uma vez; pode repetir). Rodar como root. Depois: wsl --terminate ci-iafest.
set -euo pipefail
[ "$(id -u)" = 0 ] && [ "${WSL_DISTRO_NAME:-}" = ci-iafest ] || { echo "recusado: rode como root no ci-iafest"; exit 1; }
export DEBIAN_FRONTEND=noninteractive
for u in ci ci-r1 ci-r2 ci-r3; do
  id -u "$u" >/dev/null 2>&1 || useradd -m -s /bin/bash "$u"
  chmod 700 "/home/$u"
done
cat > /etc/wsl.conf <<'C'
[automount]
enabled=false
mountFsTab=false
[interop]
enabled=false
appendWindowsPath=false
[boot]
systemd=true
[user]
default=ci
[network]
generateHosts=true
generateResolvConf=false
C
# DNS fixo: o padrão fica em /mnt/wsl, que os executores não enxergam.
systemctl disable -q --now systemd-resolved 2>/dev/null || true
ln -sf /dev/null /etc/tmpfiles.d/systemd-resolve.conf
rm -f /etc/resolv.conf; echo "nameserver 10.255.255.254" > /etc/resolv.conf
# Com o acerto de hora do Windows, este fazia o relógio voltar cerca de 1 s a cada 32 s.
systemctl disable -q --now systemd-timesyncd 2>/dev/null || true
systemctl mask -q systemd-timesyncd
apt-get update -q >/dev/null
apt-get install -yq --no-install-recommends ca-certificates curl git iproute2 nftables python3 xz-utils unzip postgresql-common >/dev/null
if [ ! -x /usr/lib/postgresql/18/bin/postgres ]; then
  /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y >/dev/null
  grep -qx 'create_main_cluster = false' /etc/postgresql-common/createcluster.conf || echo 'create_main_cluster = false' >> /etc/postgresql-common/createcluster.conf
  apt-get install -yq --no-install-recommends postgresql-18 >/dev/null
fi
/usr/lib/postgresql/18/bin/postgres --version
echo "preparado; agora rode no PowerShell: wsl --terminate ci-iafest"
