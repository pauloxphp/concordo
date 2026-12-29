package nuvem

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"testing/fstest"
)

// contaFalsa responde como a API da Cloudflare (formato copiado do que a
// ferramenta oficial, wrangler, envia e recebe).
type contaFalsa struct {
	t         *testing.T
	sub       string
	ocupados  int
	contas    int
	scripts   map[string]string // nome -> classe do Durable Object
	semEmail  bool
	metadata  map[string]any
	partes    map[string]string
	rotas     []string
	publicado string
}

func (c *contaFalsa) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	ok := func(v any) {
		json.NewEncoder(w).Encode(map[string]any{"success": true, "errors": []any{}, "result": v})
	}
	erro := func(st, cod int) {
		w.WriteHeader(st)
		json.NewEncoder(w).Encode(map[string]any{"success": false, "errors": []any{map[string]any{"code": cod, "message": "x"}}, "result": nil})
	}
	c.rotas = append(c.rotas, r.Method+" "+r.URL.Path)
	if !strings.HasPrefix(r.UserAgent(), "Concordo/") {
		c.t.Error("pedido sem identificação: ", r.UserAgent())
	}
	if r.Header.Get("Authorization") != "Bearer token-certo-1234567890" {
		erro(403, 9109)
		return
	}
	nome := strings.Split(strings.TrimPrefix(r.URL.Path, "/accounts/c1/workers/scripts/"), "/")[0]
	switch {
	case r.URL.Path == "/accounts":
		v := []any{}
		for i := range c.contas {
			v = append(v, map[string]string{"id": "c" + string(rune('1'+i)), "name": "Conta"})
		}
		ok(v)
	case r.URL.Path == "/accounts/c1/workers/subdomain" && r.Method == "GET":
		if c.sub == "" {
			erro(404, 10007)
			return
		}
		ok(map[string]string{"subdomain": c.sub})
	case r.URL.Path == "/accounts/c1/workers/subdomain" && r.Method == "PUT":
		if c.ocupados > 0 {
			c.ocupados--
			erro(409, 10031)
			return
		}
		var b struct{ Subdomain string }
		json.NewDecoder(r.Body).Decode(&b)
		c.sub = b.Subdomain
		ok(b)
	case strings.HasSuffix(r.URL.Path, "/settings"):
		if cl, tem := c.scripts[nome]; tem {
			ok(map[string]any{"bindings": []any{map[string]string{"type": "durable_object_namespace", "class_name": cl}}})
			return
		}
		erro(404, 10007)
	case strings.HasSuffix(r.URL.Path, "/subdomain") && r.Method == "POST":
		c.publicado = nome
		ok(map[string]bool{"enabled": true})
	case r.Method == "PUT":
		if c.semEmail {
			erro(403, 10034)
			return
		}
		m, err := r.MultipartReader()
		if err != nil {
			c.t.Fatal(err)
		}
		c.partes = map[string]string{}
		for {
			p, err := m.NextPart()
			if err == io.EOF {
				break
			}
			b, _ := io.ReadAll(p)
			if p.FormName() == "metadata" {
				c.metadata = nil
				json.Unmarshal(b, &c.metadata)
				continue
			}
			if p.FileName() != p.FormName() {
				c.t.Errorf("parte %q com arquivo %q", p.FormName(), p.FileName())
			}
			c.partes[p.FormName()] = p.Header.Get("Content-Type")
		}
		c.scripts[nome] = "Sala"
		ok(map[string]string{"id": nome})
	default:
		c.t.Error("rota inesperada: ", r.Method, r.URL.Path)
		erro(404, 7003)
	}
}

var pagina = fstest.MapFS{"index.html": {Data: []byte("oi")}, "fontes/a.woff2": {Data: []byte{0, 1, 2}}, "fontes/LICENCA.txt": {Data: []byte("x")}}

func usar(t *testing.T, c *contaFalsa) {
	c.t = t
	if c.scripts == nil {
		c.scripts = map[string]string{}
	}
	if c.contas == 0 {
		c.contas = 1
	}
	s := httptest.NewServer(c)
	antes := API
	API = s.URL
	t.Cleanup(func() { API = antes; s.Close() })
}

const certo = "token-certo-1234567890"

func TestPublicarContaNova(t *testing.T) {
	c := &contaFalsa{ocupados: 1}
	usar(t, c)
	s, err := Publicar(context.Background(), certo, pagina, "2.0", "Os Cria", "seg", nil)
	if err != nil {
		t.Fatal(err)
	}
	if s.Endereco != "https://concordo."+c.sub+".workers.dev" || !strings.HasPrefix(c.sub, "turma-") || len(s.Chave) != 32 || c.publicado != "concordo" {
		t.Errorf("%+v %+v", s, c)
	}
	if c.metadata["main_module"] != "worker.js" || c.metadata["migrations"] == nil {
		t.Errorf("%v", c.metadata)
	}
	if c.partes["worker.js"] != "application/javascript+module" || c.partes["paginas.js"] != "application/javascript+module" || c.partes["p2.bin"] != "application/octet-stream" || len(c.partes) != 4 {
		t.Errorf("%v", c.partes)
	}
	segredos := map[string]string{}
	for _, b := range c.metadata["bindings"].([]any) {
		m := b.(map[string]any)
		if x, _ := m["text"].(string); x != "" {
			segredos[m["name"].(string)] = m["type"].(string) + ":" + x
		}
	}
	if segredos["CHAVE"] != "secret_text:"+s.Chave || segredos["SEGREDO"] != "secret_text:seg" || segredos["GRUPO"] != "plain_text:Os Cria" {
		t.Errorf("%v", segredos)
	}

	// Atualizar: mesma sala, mesma chave, sem criar o banco de novo.
	d, err := Publicar(context.Background(), certo, pagina, "2.1", "Os Cria", "seg", s)
	if err != nil || *d != *s || c.metadata["migrations"] != nil {
		t.Errorf("%+v %v %v", d, err, c.metadata["migrations"])
	}
}

func TestPublicarNaoPassaPorCima(t *testing.T) {
	c := &contaFalsa{sub: "paulo", scripts: map[string]string{"concordo": "SiteDaEscola"}}
	usar(t, c)
	s, err := Publicar(context.Background(), certo, pagina, "2.0", "G", "s", nil)
	if err != nil || !strings.HasPrefix(s.Nome, "concordo-") || c.scripts["concordo"] != "SiteDaEscola" || s.Endereco != "https://"+s.Nome+".paulo.workers.dev" {
		t.Errorf("%+v %v %v", s, err, c.scripts)
	}
	if c.metadata["migrations"] == nil {
		t.Error("sala nova sem criar o banco")
	}
}

func TestPublicarErros(t *testing.T) {
	c := &contaFalsa{contas: 2}
	usar(t, c)
	if _, err := Publicar(context.Background(), certo, pagina, "", "", "", nil); err == nil || !strings.Contains(Explicar(err), "2 contas") || len(c.rotas) != 1 {
		t.Error(err, c.rotas)
	}
	if _, err := Publicar(context.Background(), "token-errado-0000000000", pagina, "", "", "", nil); !strings.Contains(Explicar(err), "não aceitou a chave") {
		t.Error(err)
	}
	c.contas, c.semEmail = 1, true
	if _, err := Publicar(context.Background(), certo, pagina, "", "", "", nil); !strings.Contains(Explicar(err), "confirmar o e-mail") {
		t.Error(err)
	}
	API = "http://127.0.0.1:1"
	if _, err := Publicar(context.Background(), certo, pagina, "", "", "", nil); !strings.Contains(Explicar(err), "Sem conexão") {
		t.Error(err)
	}
	if Explicar(errors.New("a")) != "a" {
		t.Error("erro comum deveria passar direto")
	}
}

func TestLimparChave(t *testing.T) {
	if s, err := LimparChave("  cfut_abcDEF0123456789-xyz\r\n"); err != nil || s != "cfut_abcDEF0123456789-xyz" {
		t.Error(s, err)
	}
	for _, r := range []string{"", "abc", "https://dash.cloudflare.com/profile/api-tokens", "uma frase copiada de outro lugar qualquer", strings.Repeat("a", 400)} {
		if _, err := LimparChave(r); err == nil {
			t.Errorf("aceitou %q", r)
		}
	}
}

// Com a sala de verdade rodando no ambiente da Cloudflare: SALA=endereço CHAVE=chave
func TestDono(t *testing.T) {
	if os.Getenv("SALA") == "" {
		t.Skip("sem SALA")
	}
	ctx := context.Background()
	s := &Servidor{Endereco: os.Getenv("SALA"), Chave: os.Getenv("CHAVE")}
	e, err := s.Ver(ctx)
	if err != nil || e.Grupo == "" || len(e.Segredo) != 64 || e.Livre {
		t.Fatalf("%+v %v", e, err)
	}
	if e, err = s.MudarLivre(ctx, true); err != nil || !e.Livre {
		t.Errorf("%+v %v", e, err)
	}
	if e, err = s.MudarLivre(ctx, false); err != nil || e.Livre {
		t.Errorf("%+v %v", e, err)
	}
	if _, err := (&Servidor{Endereco: s.Endereco, Chave: "errada"}).Ver(ctx); err == nil {
		t.Error("aceitou a chave errada")
	}
}
