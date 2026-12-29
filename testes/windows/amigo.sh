# O programa que o dono manda para os amigos, com a sala no PC do dono (pc) e na nuvem.
. "$(dirname "$0")/lib.sh"; preparar ${TELA:-100} amigo
Q=http://127.0.0.1:$PORTA; log=$L/Concordo/concordo-aabbccdd.log
fazer() { mkdir -p "$T/amigo-$1"; "$T/ajuda" amigo "$T/Concordo.exe" "$T/amigo-$1/Concordo.exe" "$2" "$3"; }
fazer lento $Q/lento ""; fazer pc $Q ""; fazer nuvem "" $Q/sala

abrir "$T/amigo-lento"; foto amigo-procurando; fechar_x
ok "X procurando: encerrou" esperar 5 sumiu; ok "X procurando: registro limpo" sem_defeito "$log" fechado
limpar; abrir "$T/amigo-pc" 2; foto amigo-fechada; fechar_x
ok "X com a sala fechada: encerrou" esperar 5 sumiu; ok "X com a sala fechada: registro limpo" sem_defeito "$log" fechado

"$T/ajuda" avisar $Q $Q/sala
for g in pc nuvem; do
  limpar; echo 6 >"$C/demora.txt"; A=$T/amigo-$g; abrir "$A" 1; foto amigo-$g-aberta; fechar_x 2
  ok "$g, X com a sala carregando: a janela some" some; ok "$g, X com a sala carregando: o programa continua" vivos
  sleep 5; titulo 2 0; ok "$g: a transparência funciona" esperar 4 contem "opaca=80%" "$C/janela.txt"
  [ $g = nuvem ] || ok "$g: a ponte funciona" contem "ponte ligada" "$C/janela.txt"
  ligar "$A"; sleep 2; ok "$g: abrir de novo não abre outra sala" salas 1
  falsos mandar Concordo-aabbccdd 0x11 0; ok "$g: aceita desligar o Windows" contem "respondeu=true resposta=1" "$C/resposta.txt"
  sleep 18; ok "$g: segue ligado com a sala aberta" vivos; [ $g = nuvem ] || ok "$g: a ponte não caiu" [ "$(grep -c caiu "$C/janela.txt")" = 0 ]
  printf FECHAR >"$C/titulo.txt"; sleep 3; rm -f "${C:?}"/{titulo,demora}.txt; ligar "$A"
  ok "$g: reabrir 3 s depois de fechar abre a sala" esperar 6 salas 2
  sleep 1; printf FECHAR >"$C/titulo.txt"; ok "$g: sai sozinho depois da sala" esperar 45 sumiu; ok "$g: registro limpo" sem_defeito "$log" fechado
done
