//go:build ignore

// Lado de fora dos testes no Wine: a Cloudflare e o quadro de recados de mentira, o programa de
// um amigo e uma pessoa dentro da sala.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"

	"concordo/amigos"

	"github.com/coder/websocket"
)

const chave = "token-certo-1234567890"

func grupo(quadro, endereco string) amigos.Grupo {
	return amigos.Grupo{ID: "aabbccdd", Nome: "Os Cria", Segredo: strings.Repeat("ab", 32), Quadro: quadro, Endereco: endereco}
}

func morrer(err error) {
	if err != nil {
		fmt.Println(err)
		os.Exit(1)
	}
}

func main() {
	a := os.Args[2:]
	switch os.Args[1] {
	case "nuvem":
		nuvem(a[0])
	case "amigo": // CONCORDO.EXE SAIDA QUADRO ENDERECO
		b, err := os.ReadFile(a[0])
		morrer(err)
		b, err = amigos.Juntar(b, grupo(a[2], a[3]))
		morrer(err)
		morrer(os.WriteFile(a[1], b, 0o755))
	case "avisar": // QUADRO ENDERECO (vazio = fechou)
		morrer(grupo(a[0], "").Publicar(context.Background(), amigos.Recado{Endereco: a[1], Grupo: "Os Cria", Em: time.Now().UnixMilli()}))
	case "gente": // ENDERECO SALA.JSON NOME
		gente(a[0], a[1], a[2])
	}
}

// gente entra na sala, escreve uma mensagem e fica até a sala fechar.
func gente(onde, arq, nome string) {
	b, err := os.ReadFile(arq)
	morrer(err)
	var c struct {
		Convite string
		Canais  []struct{ ID string }
	}
	morrer(json.Unmarshal(b, &c))
	ctx := context.Background()
	ws, _, err := websocket.Dial(ctx, onde+"/ws", nil)
	morrer(err)
	ws.SetReadLimit(1 << 20)
	manda := func(m map[string]any) { b, _ := json.Marshal(m); ws.Write(ctx, websocket.MessageText, b) }
	manda(map[string]any{"t": "entrar", "nome": nome, "convite": c.Convite, "aparelho": strings.Repeat("a", 32)})
	for {
		_, b, err := ws.Read(ctx)
		if err != nil {
			fmt.Println("saiu")
			return
		}
		var m struct{ T, Motivo string }
		json.Unmarshal(b, &m)
		if m.T == "recusado" {
			fmt.Println("recusado:", m.Motivo)
		}
		if m.T == "ola" {
			manda(map[string]any{"t": "mensagem", "canal": c.Canais[0].ID, "texto": "nao me perca"})
			fmt.Println("entrou")
		}
	}
}

// nuvem responde pela API da Cloudflare, pela sala publicada e pelo quadro de recados.
func nuvem(porta string) {
	var mu sync.Mutex
	recados := map[string][]string{}
	publicada := false
	http.HandleFunc("/client/v4/", func(w http.ResponseWriter, r *http.Request) {
		io.Copy(io.Discard, r.Body)
		responder := func(st, cod int, x any) {
			w.WriteHeader(st)
			erros := []any{}
			if cod != 0 {
				erros = append(erros, map[string]any{"code": cod, "message": "de mentira"})
			}
			json.NewEncoder(w).Encode(map[string]any{"success": cod == 0, "errors": erros, "result": x})
		}
		p := strings.TrimPrefix(r.URL.Path, "/client/v4")
		switch {
		case r.Header.Get("Authorization") != "Bearer "+chave:
			responder(403, 9109, nil)
		case p == "/accounts":
			responder(200, 0, []any{map[string]string{"id": "c1", "name": "Conta"}})
		case strings.HasSuffix(p, "/workers/subdomain"):
			responder(200, 0, map[string]string{"subdomain": "turma"})
		case strings.HasSuffix(p, "/settings") && !publicada:
			responder(404, 10007, nil)
		default:
			publicada = publicada || r.Method == http.MethodPut
			responder(200, 0, map[string]any{"bindings": []any{map[string]string{"type": "durable_object_namespace", "class_name": "Sala"}}})
		}
	})
	http.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		topico, lendo := strings.CutSuffix(r.URL.Path, "/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/dono"):
			json.NewEncoder(w).Encode(map[string]any{"Grupo": "Os Cria", "Segredo": strings.Repeat("ab", 32), "Convite": "x", "Presentes": []string{"Bia"}})
		case strings.HasSuffix(r.URL.Path, "/saude"):
			io.WriteString(w, amigos.Presente)
		case strings.HasPrefix(topico, "/lento/"):
			mu.Unlock()
			time.Sleep(25 * time.Second)
			mu.Lock()
		case lendo:
			for _, m := range recados[topico] {
				json.NewEncoder(w).Encode(map[string]string{"event": "message", "message": m})
			}
		case r.Method == http.MethodPost:
			b, _ := io.ReadAll(r.Body)
			recados[topico] = append(recados[topico], string(b))
		}
	})
	morrer(http.ListenAndServe("127.0.0.1:"+porta, nil))
}
