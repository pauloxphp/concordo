# Concordo

Sala de voz, tela, câmera e conversa para um grupo de amigos, em janela própria. Fica no ar 24 horas no plano grátis da Cloudflare ou no seu próprio PC. O dono manda um programa para os amigos, que abrem e entram, sem link nem código.

![Assistindo a tela de um amigo](docs/tela.png)

![Temas](docs/temas.png)

Criado por **Paulo** ([@pauloxphp](https://github.com/pauloxphp)).

## O que tem

- Voz com indicador de quem fala, volume por pessoa, mudo e apertar para falar.
- Tela em até 1080p a 60 quadros, com som, tela cheia e janelinha. Só recebe quem clica em Assistir.
- Câmera, canais de conversa, arquivos, imagens coladas, emojis e aviso de digitação.
- Contas com nome e senha: cria uma vez, e o aparelho fica dentro. Foto, cor e tema por pessoa.
- A voz e a tela continuam mesmo quando a ligação com a sala cai.
- Filtro de barulho no próprio PC (RNNoise ou GTCRN) e aviso de microfone sem som.
- Programa dos amigos: gerado pelo dono com um clique, já sabe onde fica a sala.
- Link para celular e navegador, com ou sem convite.
- Dono da sala: renomeia, apaga canais, remove pessoas (barrando o aparelho) e troca a chave do grupo.
- Seis temas, um deles transparente, e a opção de deixar a janela por cima do jogo.
- Computador e celular.

O uso está no [LEIA-ME.txt](LEIA-ME.txt).

## Como funciona

Voz, câmera e tela não passam pelo servidor: vão de um PC para o outro com WebRTC. O servidor cuida da conversa, dos arquivos e de apresentar os PCs. Ele existe em duas versões, que falam a mesma língua com a página:

- **Na nuvem** (`nuvem/worker.js`): um Cloudflare Worker com um Durable Object, que dorme quando ninguém fala. O programa publica a sala na conta do dono pela API da Cloudflare.
- **Neste PC** (`sala/`): um servidor em Go que só o próprio PC alcança (`127.0.0.1`), ligado à internet pelo [Cloudflare Tunnel](https://github.com/cloudflare/cloudflared). Como o endereço muda a cada abertura, ele é deixado, criptografado, num tópico do [ntfy](https://ntfy.sh), onde o programa dos amigos o encontra.

O programa dos amigos é o mesmo `Concordo.exe` com os dados do grupo escritos no fim do arquivo. A janela é a do Edge (ou Chrome) em modo aplicativo, com perfil separado.

## Endereço fixo sem a nuvem

Com a sala neste PC, o link muda a cada abertura. Com um domínio na Cloudflare, crie um túnel apontando para `http://127.0.0.1:8777` e salve `dados/ajustes.json`:

```json
{ "endereco": "https://sala.seudominio.com", "token_tunel": "..." }
```

`"quadro": "https://ntfy.seudominio.com"` troca o ntfy.sh por um servidor seu.

## Quando duas pessoas não se conectam

Algumas redes impedem a ligação direta. Um servidor TURN resolve, repassando a voz e a tela. Feche o Concordo e acrescente em `servidores_ice`, no `dados/sala.json`:

```json
{ "urls": ["turn:turn.exemplo.com:3478"], "username": "...", "credential": "..." }
```

## Senhas

A página faz 600 mil voltas de PBKDF2 com o sal da sala e manda só o resultado; o servidor guarda um resumo dele com outro sal. A senha não sai do PC da pessoa.

## Compilar

Com Go 1.27 ou mais novo:

```bash
GOOS=windows GOARCH=amd64 go build -trimpath -ldflags "-s -w -H windowsgui" -o Concordo.exe .
```

Fora do Windows, o mesmo código vira um servidor de linha de comando, para deixar a sala sempre ligada:

```bash
go build -o concordo . && ./concordo -ouvir 127.0.0.1:8777 -endereco https://sala.seudominio.com
```

Testes (os de ponta a ponta pedem Node e Playwright):

```bash
go test ./... && node testes/todos.js
```

A janela do programa é testada no Wine, em Linux: `testes/windows/todos.sh`.

## Como o código está dividido

| Parte | Função |
|---|---|
| `sala/` | Servidor em Go: pessoas, canais, mensagens, arquivos e sinal da voz. |
| `nuvem/` | O mesmo servidor para a Cloudflare (`worker.js`) e quem o publica. |
| `amigos/` | Como o programa dos amigos acha a sala e a ponte até ela. |
| `web/` | A página: `voz.js` (WebRTC), `rede.js` (ligação com a sala), `ruido.js`, `conta.js`, `diario.js` (registro), `temas.js`, `janela.js` (transparência), `conversa.js`, `palco.js`, `app.js`. |
| `testes/` | Testes de ponta a ponta com navegador. |
| `tunel.go`, `cloudflared_windows.go` | Túnel até a internet. |
| `main_windows.go`, `nuvem_windows.go`, `amigo_windows.go` | Telas do dono e dos amigos. |
| `app_windows.go`, `janela_sala_windows.go`, `janela_windows.go` | Janela da sala, transparência e desenho das telas. |

## Créditos

Copyright (c) 2026 Paulo (pauloxphp). Usa coder/websocket, golang.org/x/sys, golang.org/x/text, web-noise-suppressor (RNNoise e GTCRN) e as fontes Bricolage Grotesque, Figtree e Jersey 10; as licenças estão em [LICENCAS-DE-TERCEIROS.txt](LICENCAS-DE-TERCEIROS.txt).
