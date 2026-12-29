# O programa do dono com a sala neste PC.
. "$(dirname "$0")/lib.sh"; preparar ${TELA:-100} dono
G=$T/sala-dono; log=$G/dados/concordo.log
nova() { rm -rf "${G:?}"; mkdir -p "$G/dados"; cp "$T/Concordo.exe" "$G"; echo "{\"quadro\":\"http://127.0.0.1:$PORTA\",\"porta\":$AQUI}" >"$G/dados/ajustes.json"; [ -z "${1:-}" ] || cp "$T/falsos.exe" "$G/dados/cloudflared.exe"; }
gente() { "$T/ajuda" gente http://127.0.0.1:$AQUI "$G/dados/sala.json" "$1" >"$T/gente.txt" 2>&1 & esperar 5 contem entrou "$T/gente.txt"; sleep .8; }
guardado() { python3 -c "import json,sys;c=json.load(open(sys.argv[1]));sys.exit(not any(p['nome']=='Bia' for p in c['pessoas']))" "$G/dados/sala.json" && grep -rqs --include='*.json*' 'nao me perca' "$G/dados"; }

nova; abrir "$G"; foto dono-escolha; fechar_x
ok "X na escolha: encerrou" esperar 5 sumiu; ok "X na escolha: registro limpo" sem_defeito "$log" fechada
nova; abrir "$G"; clique 270 250 .8; foto dono-assistente; fechar_x
ok "X no assistente: encerrou" esperar 5 sumiu; ok "X no assistente: registro limpo" sem_defeito "$log" fechada

nova tunel; abrir "$G" 2; foto dono-vazia; ok "sala vazia: programa e túnel ligados" [ $(meus | wc -l) -ge 2 ]; fechar_x
ok "X na sala vazia: programa e túnel encerraram" esperar 6 sumiu; ok "X na sala vazia: registro limpo" sem_defeito "$log" fechada

abrir "$G" 2; gente Bia; fechar_x 1; foto dono-com-gente
ok "X com gente: pergunta e continua" vivos; ok "X com gente: a pessoa segue na sala" [ "$(tail -1 "$T/gente.txt")" = entrou ]
xdotool key Escape; sleep .5; fechar_x 1; ok "X depois de desistir: pergunta de novo" vivos; fechar_x
ok "segundo X: encerrou" esperar 6 sumiu; ok "segundo X: registro limpo" sem_defeito "$log" fechada; ok "conta e mensagem guardadas" guardado

abrir "$G"; ligar "$G"; sleep 3; ok "abrir duas vezes: uma janela só" [ "$(xdotool search --onlyvisible --name '^Concordo$' | wc -l)" = 1 ]
fechar_x; ok "abrir duas vezes: nada sobrou" esperar 6 sumiu
abrir "$G"; fechar_x 3; abrir "$G"; ok "reabrir 3 s depois: abriu" achar
fechar_x .1; ligar "$G"; sleep 5; ok "reabrir na mesma hora: abriu" achar

gente Leo; falsos mandar Concordo 0x11 0; ok "desligar o Windows: aceita" contem "respondeu=true resposta=1" "$C/resposta.txt"
falsos mandar Concordo 0x16 1; derrubar; ok "desligar o Windows: nada perdido" guardado
abrir "$G"; ok "depois de desligar: a sala abre" achar; ok "depois de desligar: nada perdido" guardado
