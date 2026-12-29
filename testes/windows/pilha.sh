# Acha a janela da sala 600 vezes, com a pilha do Go em tamanhos diferentes.
. "$(dirname "$0")/lib.sh"; preparar ${TELA:-100} pilha
titulo 0 0; wn "$C/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" >/dev/null 2>&1 & esperar 10 contem opaca "$C/janela.txt"
wn "$T/pilha.exe" -test.run Pilha -test.v >"$T/pilha.txt" 2>&1; achou=$(grep -o 'não achou.*' "$T/pilha.txt" | tr -d '\r')
ok "pilha: ${achou:-o teste não rodou}" contem "em 0 de 600" "$T/pilha.txt"
