# O programa do dono com a sala na nuvem.
. "$(dirname "$0")/lib.sh"; preparar ${TELA:-100} nuvem
G=$T/sala-nuvem; log=$G/dados/concordo.log; mkdir -p "$G/dados"; cp "$T/Concordo.exe" "$G"
echo "{\"endereco\":\"http://127.0.0.1:$PORTA/sala\",\"chave_do_dono\":\"x\",\"nome_na_cloudflare\":\"concordo\"}" >"$G/dados/nuvem.json"

abrir "$G" 2; foto nuvem-sem-sala; fechar_x
ok "X sem a sala aberta: encerrou" esperar 5 sumiu; ok "X sem a sala aberta: registro limpo" sem_defeito "$log" fechada

echo 5 >"$C/demora.txt"; abrir "$G" 2; clique 270 115 1; fechar_x 2
ok "X com a sala carregando: a janela some" some; ok "X com a sala carregando: o programa continua" vivos
sleep 4; titulo 1 0; ok "X com a sala carregando: a transparência funciona" esperar 4 contem "opaca=90%" "$C/janela.txt"
printf FECHAR >"$C/titulo.txt"; ok "X com a sala carregando: sai junto com a sala" esperar 5 sumiu; limpar

abrir "$G" 2; clique 270 115 2; ok "Entrar na sala: abriu a janela" salas 1; fechar_x
ok "X com a sala aberta: a janela some" esperar 3 some; ok "X com a sala aberta: o programa continua" vivos
titulo 3 1; ok "programa fechado no X: 30% transparente e por cima" esperar 4 contem "opaca=70% porCima=true" "$C/janela.txt"; foto nuvem-transparente
titulo 0 0; sleep 1.5; ok "programa fechado no X: volta ao normal" [ "$(tail -1 "$C/janela.txt")" = "opaca=100% porCima=false" ]
ligar "$G"; sleep 2; ok "abrir de novo mostra o programa" achar; ok "abrir de novo não abre outra sala" salas 1
fechar_x; ok "segundo X: esconde de novo" esperar 3 some; ok "segundo X: o programa continua" vivos
printf FECHAR >"$C/titulo.txt"; ok "fechou a sala: o programa sai sozinho" esperar 5 sumiu; ok "saiu sozinho: registro limpo" sem_defeito "$log" fechada

limpar; rm -f "${G:?}/dados/nuvem.json"; cp "$T/falsos.exe" "$G/dados/cloudflared.exe"; echo "{\"quadro\":\"http://127.0.0.1:$PORTA\",\"porta\":$AQUI}" >"$G/dados/ajustes.json"
abrir "$G" 2; clique 270 115 2; ok "levar para a nuvem: sala deste PC aberta" contem "localhost" "$C/args.txt"
xdotool windowactivate --sync $W; clique 400 174 .8; falsos copiar token-certo-1234567890; foto nuvem-levar; clique 270 470 .5
ok "levar para a nuvem: a janela antiga fechou" esperar 20 contem fechada "$C/janela.txt"
ok "levar para a nuvem: nuvem.json gravado" python3 -c "import json;json.load(open('$G/dados/nuvem.json'))"
esperar 25 contem "sala na nuvem em" "$log"; sleep 7; foto nuvem-levada; clique 270 115 2
ok "levar para a nuvem: Entrar abre a sala nova" [ "$(tail -n +2 "$C/args.txt" | grep -c "127.0.0.1:$PORTA/concordo")" = 1 ]
fechar_x 2; ok "levada: X esconde e o programa continua" vivos; printf FECHAR >"$C/titulo.txt"; ok "levada: sai sozinho com a sala" esperar 5 sumiu
