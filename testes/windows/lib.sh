# Funções para dirigir o Concordo.exe no Wine. Quem chama já definiu T (pasta temporária) e PORTA.
set -u; : "${T:?}" "${PORTA:?}"
# preparar TELA NOME: liga uma tela só deste roteiro e um Windows de mentira, copiado de T/wine.
# AQUI é a porta da sala neste PC, diferente em cada tela.
preparar() {
  D=$1 AQUI=$((PORTA+1+$1%10)) P=$T/$2 C=$T/$2/drive_c; export DISPLAY=:$D; [ -d "$P" ] || cp -r "$T/wine" "$P"
  Xvfb :$D -screen 0 1000x820x24 >/dev/null 2>&1 & XP=$!; sleep .6; openbox >/dev/null 2>&1 & OB=$!; trap encerrar EXIT
  local e="$C/Program Files (x86)/Microsoft/Edge/Application"; mkdir -p "$e"; cp "$T/falsos.exe" "$e/msedge.exe"
  L=$(ls -d "$C"/users/*/AppData/Local | grep -v Public | head -1); limpar
}
limpar() { rm -f "${C:?}"/{args,janela,titulo,demora,resposta}.txt; rm -rf "${L:?}/Concordo" "${L:?}/Resenha"; }
# O Wine herda variáveis do sistema (procurador, idioma) e se comporta diferente: ambiente limpo.
wn() { env -i HOME="$T" PATH=/usr/bin:/bin WINEPREFIX="$P" WINEDEBUG=-all LANG=C.UTF-8 DISPLAY=:$D wine "$@"; }
falsos() { rm -f "${C:?}/resposta.txt"; wn "$T/falsos.exe" "$@" >/dev/null 2>&1; }
achar() { W=$(xdotool search --onlyvisible --name '^Concordo$' 2>/dev/null | tail -1); [ -n "$W" ]; }
esperar() { local fim=$(($(date +%s%N) + $1*1000000000)); shift; until "$@"; do [ $(date +%s%N) -gt $fim ] && return 1; sleep .1; done; }
ligar() { (cd "$1" && wn Concordo.exe >>"$T/saida-$D.txt" 2>&1) & }
abrir() { ligar "$1"; esperar 30 achar; sleep ${2:-1}; }
foto() { [ -z "${FOTOS:-}" ] || import -window root "$FOTOS/$1.png"; }
clique() { xdotool mousemove --window $W $1 $2; sleep .15; xdotool click 1; sleep ${3:-.5}; }
fechar_x() { achar; xdotool windowactivate --sync $W; sleep .2; xdotool key alt+F4; sleep ${1:-0}; }
# titulo TRANSPARENCIA POR_CIMA: o que a página pede pelo título da janela
titulo() { python3 -c "import sys;open(sys.argv[1],'w').write('Sala | Os Cria\u2062'+'\u2063'*$1+'\u2064'*$2)" "$C/titulo.txt"; }
meus() { local p; for p in $(pgrep -f '(Concordo|cloudflared)\.exe'); do { tr '\0' '\n' <"/proc/$p/environ" | grep -qx "WINEPREFIX=$P" && echo $p; } 2>/dev/null; done; }
vivos() { [ -n "$(meus)" ]; }
sumiu() { ! vivos; }
some() { ! achar; }
contem() { grep -q -- "$1" "$2" 2>/dev/null; }
linhas() { cat "$1" 2>/dev/null | wc -l; }
salas() { [ "$(linhas "$C/args.txt")" = $1 ]; } # quantas vezes o programa abriu o Edge
# ok TEXTO COMANDO...: diz se o comando deu certo
ok() { local t=$1; shift; if "$@"; then echo "ok    $t"; else echo "FALHA $t"; fi; }
sem_defeito() { ! grep -qE 'panic|fatal error|goroutine ' "$1" && [ "$(tail -1 "$1" | cut -d' ' -f3-)" = "$2" ]; }
derrubar() { env -i HOME="$T" PATH=/usr/bin:/bin WINEPREFIX="$P" wineserver -k 2>/dev/null; esperar 5 sumiu; }
encerrar() { derrubar; kill $OB $XP $(jobs -p) 2>/dev/null; wait 2>/dev/null; }
