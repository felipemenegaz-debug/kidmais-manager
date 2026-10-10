#!/usr/bin/env bash
# Gates de Node no SHA congelado, um de cada vez (sequenciais), cada um com registro: gate, comando, sha, árvore
# antes/depois, início/fim UTC, código de saída do processo e resumo. Uso: gates-node.sh <worktree> <dir-gates>
set -u
W="$1"; G="$2"; mkdir -p "$G"
SP="$(cd "$(dirname "$0")" && pwd)"
NODE=C:/Users/Glass/AppData/Local/Temp/claude/D--glass-KidMais-Manager-kidmais-manager-ai-master/d4796071-ef3c-4c91-a3b8-c836972d8bb6/scratchpad/node22/node-v22.23.2-win-x64/node.exe
NODEDIR=C:\\Users\\Glass\\AppData\\Local\\Temp\\claude\\D--glass-KidMais-Manager-kidmais-manager-ai-master\\d4796071-ef3c-4c91-a3b8-c836972d8bb6\\scratchpad\\node22\\node-v22.23.2-win-x64
cd "$W" || exit 9
arvore() { echo "[$(git -C "$W" status --short | tr '\n' '|' | sed 's/|$//; s/|/ | /g')]"; }
utc() { date -u +%Y-%m-%dT%H:%M:%SZ; }
registrar() { # nome comando inicio fim codigo resumo
  { echo "gate: $1"; echo "comando: $2"; echo "sha: $SHA"; echo "arvore_antes: $ARV"; echo "inicio_utc: $3"; echo "fim_utc: $4";
    echo "codigo_saida_processo: $5"; echo "resumo: $6"; echo "sha_depois: $(git -C "$W" rev-parse HEAD)"; echo "arvore_depois: $(arvore)"; } > "$G/$1-registro.txt"
}

# 1. Unitárias
SHA=$(git rev-parse HEAD); ARV=$(arvore)
ls lib/whatsapp/atendimento/*.test.ts lib/whatsapp/atendimento/walle/*.test.ts scripts/walle-avaliacao/*.test.mjs components/admin/atendimento/*.test.ts scripts/production/*.test.mjs lib/inteligencia/arquitetura.test.ts lib/integracoes/gupshup/*.test.ts | grep -v postgres > "$G/unitarias-arquivos.txt"
I=$(utc); "$NODE" --experimental-strip-types --no-warnings --import ./scripts/walle-avaliacao/registrar.mjs --test $(cat "$G/unitarias-arquivos.txt") > "$G/unitarias.txt" 2>&1; C=$?; F=$(utc)
registrar unitarias "node22 --experimental-strip-types --no-warnings --import ./scripts/walle-avaliacao/registrar.mjs --test \$(unitarias-arquivos.txt, $(wc -l < "$G/unitarias-arquivos.txt") arquivos)" "$I" "$F" "$C" "$(grep -E '^# (tests|pass|fail) ' "$G/unitarias.txt" | tr '\n' ' ')"

# 2. Estática (check:v1:static: testes, TypeScript, lint e o restante do script oficial)
SHA=$(git rev-parse HEAD); ARV=$(arvore)
I=$(utc); cmd //c "set PATH=$NODEDIR;%PATH% && npm run check:v1:static > .local-ux\\int\\gates\\estatica.txt 2>&1"; C=$?; F=$(utc)
cp .local-ux/int/gates/estatica.txt "$G/estatica.txt" 2>/dev/null || true
registrar estatica "npm run check:v1:static (PATH com node22)" "$I" "$F" "$C" "$(grep -E '^# (tests|pass|fail) ' "$G/estatica.txt" | tr '\n' ' ') | erros TS: $(grep -c 'error TS' "$G/estatica.txt") | lint: $(grep -E '✖ [0-9]+ problem' "$G/estatica.txt" | tail -1)"

# 3. Equivalência com a r47 (f3c78bb), sem rede
SHA=$(git rev-parse HEAD); ARV=$(arvore)
I=$(utc); "$NODE" --experimental-strip-types --no-warnings "$SP/int-comparar-renumera.mjs" "$G/equivalencia.txt" > "$G/equivalencia-console.txt" 2>&1; C=$?; F=$(utc)
registrar equivalencia "node22 --experimental-strip-types int-comparar-renumera.mjs (r47 f3c78bb × esta worktree; regras h1–h47 + IA real gravada h44/h45/h47; sem rede)" "$I" "$F" "$C" "$(grep -E '^TOTAL' "$G/equivalencia.txt" "$G/equivalencia-console.txt" | head -1 | sed 's/^[^:]*://')"

# 4. Pausas dos corpora
SHA=$(git rev-parse HEAD); ARV=$(arvore)
I=$(utc); "$NODE" --experimental-strip-types --no-warnings "$SP/pausas-motivos.mjs" "$W" "$G/pausas-motivos.txt" > "$G/pausas-motivos-console.txt" 2>&1; C=$?; F=$(utc)
registrar pausas-motivos "node22 pausas-motivos.mjs <worktree> (motivo do resumo das pausas dos corpora: Wall-e × recepção)" "$I" "$F" "$C" "$(grep -E '^pausas' "$G/pausas-motivos.txt" "$G/pausas-motivos-console.txt" | head -1 | sed 's/^[^:]*://')"
echo FIM
