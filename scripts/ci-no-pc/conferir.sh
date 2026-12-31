#!/bin/bash
# Roda como root antes de CADA partida do executor $1 (ci-conferir@.service) e no registro. Sem prova, o executor não liga.
#  1. a porta do banco de cada executor só aceita conexão do usuário dele (o cluster descartável não tem senha);
#  2. o bloqueio de rede do serviço está valendo neste kernel (o systemd não avisa quando falta suporte).
set -euo pipefail
export PATH=/usr/sbin:/usr/bin:/sbin:/bin
i=${1:-}; case "$i" in 1|2|3) ;; *) echo "uso: ci-conferir 1|2|3"; exit 2 ;; esac
u=ci-r$i; vizinho=ci-r$((i % 3 + 1)); porta=$((55597 + i)); ip=192.168.254.254; pids=(); criado=
exec 9>/run/ci-conferir.lock; flock 9
fim() { for p in "${pids[@]}"; do kill "$p" 2>/dev/null || true; done; [ -z "$criado" ] || ip addr del "$ip/32" dev lo || true; }
trap fim EXIT
recusar() { echo "recusado: $1"; exit 1; }
nft -f - <<N || recusar "sem nftables"
add table inet ci_iafest
delete table inet ci_iafest
table inet ci_iafest {
  chain saida {
    type filter hook output priority 0; policy accept;
    tcp dport 55598 meta skuid != ci-r1 reject with tcp reset
    tcp dport 55599 meta skuid != ci-r2 reject with tcp reset
    tcp dport 55600 meta skuid != ci-r3 reject with tcp reset
  }
}
N
ouvir='import socket,sys,time;s=socket.create_server((sys.argv[1],int(sys.argv[2])));time.sleep(300)'
ligar='import socket,sys;socket.create_connection((sys.argv[1],int(sys.argv[2])),2)'
como() { local q=$1; shift; setpriv --reuid="$q" --regid="$q" --init-groups "$@"; }
# Só diz BLOQUEADO quando o kernel barra a saída (EPERM) ou descarta em silêncio (tempo esgotado); recusa e o resto são ERRO.
sondar='import socket,sys,errno
try: socket.create_connection((sys.argv[1],int(sys.argv[2])),3); print("LIGOU")
except TimeoutError: print("BLOQUEADO")
except OSError as e: print("BLOQUEADO" if e.errno==errno.EPERM else "ERRO %s" % e.errno)'
esperar() { for _ in $(seq 50); do "$@" 2>/dev/null && return 0; sleep 0.1; done; return 1; }
setpriv --reuid="$u" --regid="$u" --init-groups python3 -I -c "$ouvir" 127.0.0.1 "$porta" 9>&- & pids+=($!)
esperar como "$u" python3 -I -c "$ligar" 127.0.0.1 "$porta" || recusar "o executor não alcança a própria porta"
! como "$vizinho" python3 -I -c "$ligar" 127.0.0.1 "$porta" 2>/dev/null || recusar "outro executor alcança o banco deste"
ip addr add "$ip/32" dev lo || recusar "o endereço de teste já existe"
criado=1
python3 -I -c "$ouvir" "$ip" 55597 9>&- & pids+=($!)
esperar python3 -I -c "$ligar" "$ip" 55597 || recusar "o destino de teste não respondeu"
regras=(); while IFS= read -r l; do regras+=(-p "$l"); done < <(grep '^IPAddress' /etc/systemd/system/ci-runner@.service)
[ "${#regras[@]}" = 4 ] || recusar "regras de rede ausentes no serviço"
preso() { systemd-run --quiet --pipe --wait --collect "${regras[@]}" python3 -I -c "$sondar" "$@" 9>&- || echo "ERRO unidade"; }
python3 -I -c "$ouvir" 127.0.0.1 55596 9>&- & pids+=($!)
esperar python3 -I -c "$ligar" 127.0.0.1 55596 || recusar "o controle local não respondeu"
r=$(preso 127.0.0.1 55596); [ "$r" = LIGOU ] || recusar "o serviço não alcança o próprio Linux ($r)"
r=$(preso "$ip" 55597); [ "$r" = BLOQUEADO ] || recusar "o bloqueio da rede local não foi provado ($r)"
python3 -I -c "$ligar" "$ip" 55597 || recusar "o destino de teste caiu durante a prova"
echo "executor $i conferido"
