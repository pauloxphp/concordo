#!/bin/bash
# Testes do Concordo.exe no Wine, com o Edge, o túnel, a Cloudflare e os recados de mentira.
# Precisa de Go, wine, Xvfb, openbox, xdotool, ImageMagick e python3.
#
#   testes/windows/todos.sh              tudo (dono, nuvem, amigo, pilha)
#   testes/windows/todos.sh amigo pilha  só esses
#
# Variáveis: TELA (100) e PORTA (9390), as primeiras de cada roteiro. FOTOS, pasta para as fotos.
# WINE_BASE, um prefixo do Wine já pronto para copiar; sem ela, cria um. JUNTO=1, roda todos ao mesmo tempo.
cd "$(dirname "$0")/../.." || exit 2
export T=$(mktemp -d); trap 'kill $(jobs -p) 2>/dev/null; wait 2>/dev/null; rm -rf "${T:?}"' EXIT
[ -z "${FOTOS:-}" ] || { mkdir -p "$FOTOS"; export FOTOS=$(realpath "$FOTOS"); }
tela=${TELA:-100} porta=${PORTA:-9390} lista=${*:-dono nuvem amigo pilha} filhos=
export PORTA=$porta # também fica dentro do programa, no lugar do endereço da Cloudflare
W=(env GOOS=windows GOARCH=amd64 go)
"${W[@]}" build -trimpath -ldflags "-s -w -H windowsgui -X concordo/nuvem.API=http://127.0.0.1:$porta/client/v4 -X concordo/nuvem.formato=http://127.0.0.1:$porta/%s.%s" -o "$T/Concordo.exe" . &&
(cd testes/windows/falsos && "${W[@]}" build -ldflags "-H windowsgui" -o "$T/falsos.exe" .) &&
go build -o "$T/ajuda" testes/windows/ajuda.go &&
echo "{\"Replace\":{\"$PWD/pilha_windows_test.go\":\"$PWD/testes/windows/pilha_windows_test.go\"}}" >"$T/junto.json" &&
"${W[@]}" test -c -tags pilha -overlay "$T/junto.json" -o "$T/pilha.exe" . || exit 2
if [ -n "${WINE_BASE:-}" ]; then cp -r "$WINE_BASE" "$T/wine"; else
  env -i HOME="$T" PATH=/usr/bin:/bin WINEPREFIX="$T/wine" WINEDEBUG=-all WINEDLLOVERRIDES="mscoree,mshtml=" wineboot -i >/dev/null 2>&1; env -i HOME="$T" PATH=/usr/bin:/bin WINEPREFIX="$T/wine" wineserver -w; fi
"$T/ajuda" nuvem $porta & sleep .3
for n in $lista; do
  TELA=$tela bash "testes/windows/$n.sh" >"$T/$n.res" 2>"$T/$n.err" & tela=$((tela+1)) filhos+=" $!"
  [ -n "${JUNTO:-}" ] || { wait $!; cat "$T/$n.res"; }
done
[ -z "${JUNTO:-}" ] || { wait $filhos; cat "$T"/*.res; }
boas=$(cat "$T"/*.res | grep -c '^ok') mas=$(cat "$T"/*.res | grep -c '^FALHA')
echo "$boas de $((boas+mas)) certas"; [ -z "${VER:-}" ] || cat "$T"/*.err; [ $mas = 0 ] && [ $boas -gt 0 ]
