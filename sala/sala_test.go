package sala

import (
	"bytes"
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/coder/websocket"
)

type cliente struct {
	t  *testing.T
	ws *websocket.Conn
}

func montar(t *testing.T, pasta string) (*Sala, *httptest.Server) {
	t.Helper()
	s, err := Abrir(pasta)
	if err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(s.Servidor(fstest.MapFS{"index.html": {Data: []byte("<!doctype html>oi")}}))
	t.Cleanup(srv.Close)
	return s, srv
}

func ligar(t *testing.T, srv *httptest.Server, entrar m) *cliente {
	t.Helper()
	ws, _, err := websocket.Dial(context.Background(), strings.Replace(srv.URL, "http", "ws", 1)+"/ws", nil)
	if err != nil {
		t.Fatal(err)
	}
	ws.SetReadLimit(4 << 20)
	t.Cleanup(func() { ws.CloseNow() })
	c := &cliente{t, ws}
	entrar["t"] = "entrar"
	c.manda(entrar)
	return c
}

func (c *cliente) manda(v m) {
	c.t.Helper()
	if err := c.ws.Write(context.Background(), websocket.MessageText, empacotar(v)); err != nil {
		c.t.Fatal(err)
	}
}

// espera lê até chegar o tipo pedido; nil se não vier a tempo.
func (c *cliente) espera(tipo string, prazo time.Duration) m {
	ctx, fim := context.WithTimeout(context.Background(), prazo)
	defer fim()
	for {
		_, b, err := c.ws.Read(ctx)
		if err != nil {
			return nil
		}
		var v m
		json.Unmarshal(b, &v)
		if v["t"] == tipo {
			return v
		}
	}
}

func (c *cliente) quero(tipo string) m {
	c.t.Helper()
	v := c.espera(tipo, 3*time.Second)
	if v == nil {
		c.t.Fatalf("não chegou %q", tipo)
	}
	return v
}

func canalDe(s *Sala, voz bool) string {
	for _, c := range s.c.Canais {
		if c.Voz == voz {
			return c.ID
		}
	}
	return ""
}

func TestEntradaLivre(t *testing.T) {
	t.Parallel()
	pasta := t.TempDir()
	s, srv := montar(t, pasta)
	entrada := func() bool {
		r, err := http.Get(srv.URL + "/entrada")
		if err != nil {
			t.Fatal(err)
		}
		defer r.Body.Close()
		var v m
		json.NewDecoder(r.Body).Decode(&v)
		return v["livre"] == true
	}
	if !entrada() {
		t.Fatal("endereço sorteado deveria nascer com entrada livre")
	}
	ligar(t, srv, m{"nome": "Bia"}).quero("ola")
	a, b := ligar(t, srv, m{}), ligar(t, srv, m{"nome": "  "})
	a.quero("ola")
	b.quero("ola")
	if s.porNome("Convidado 1") == nil || s.porNome("Convidado 2") == nil || s.porNome("Bia").Dono {
		t.Error("nomes de quem entrou sem nome")
	}
	a.manda(m{"t": "perfil", "nome": "Caio"})
	a.quero("sala")
	bia := ligar(t, srv, m{"nome": "Duda"})
	bia.quero("ola")
	bia.manda(m{"t": "entrada", "livre": false})
	bia.manda(m{"t": "historico", "canal": canalDe(s, false)})
	bia.quero("historico")
	if !s.Livre() {
		t.Error("quem não é dono fechou a entrada")
	}

	// Remover alguém fecha a entrada, senão a pessoa voltaria pelo mesmo link.
	dono := ligar(t, srv, m{"nome": "Paulo", "chave": s.Chave()})
	dono.quero("ola")
	dono.manda(m{"t": "pessoa.remover", "pessoa": s.porNome("Duda").ID})
	bia.quero("removido")
	if s.Livre() || entrada() {
		t.Error("a entrada continuou livre depois de remover")
	}
	if v := ligar(t, srv, m{"nome": "Duda"}).quero("recusado"); v["motivo"] != "convite" {
		t.Errorf("voltou depois de removida: %v", v)
	}
	dono.manda(m{"t": "entrada", "livre": true})
	time.Sleep(100 * time.Millisecond)
	ligar(t, srv, m{"nome": "Edu"}).quero("ola")

	// Reabrindo, a escolha continua, quem tem nome fica e as visitas somem.
	srv.Close()
	s2, _ := montar(t, pasta)
	if !s2.Livre() || s2.porNome("Caio") == nil || s2.porNome("Convidado 2") != nil {
		t.Error("estado errado depois de reabrir")
	}
	s3, _ := montar(t, t.TempDir())
	s3.EnderecoFixo()
	if s3.Livre() {
		t.Error("endereço fixo não deveria nascer com entrada livre")
	}
}

func TestEntrada(t *testing.T) {
	t.Parallel()
	pasta := t.TempDir()
	s, srv := montar(t, pasta)
	s.MudarLivre(false)
	for nome, e := range map[string]m{"sem convite": {"nome": "X"}, "convite errado": {"nome": "X", "convite": "abc"}, "convite vazio": {"nome": "X", "convite": ""}} {
		if v := ligar(t, srv, e).quero("recusado"); v["motivo"] != "convite" || v["grupo"] != nil {
			t.Errorf("%s: %v", nome, v)
		}
	}
	dono := ligar(t, srv, m{"nome": "Paulo", "chave": s.Chave()})
	ola := dono.quero("ola")
	bia := ligar(t, srv, m{"nome": " Bia\u202e\n ", "convite": s.Convite()})
	tb := bia.quero("ola")["token"].(string)
	if p := s.porNome("Bia"); p == nil || p.Dono {
		t.Fatal("nome não foi limpo ou virou dono")
	}
	if v := ligar(t, srv, m{"nome": "bia", "convite": s.Convite(), "souEu": true}).quero("recusado"); v["motivo"] != "ocupado" {
		t.Errorf("tomou o nome de quem está na sala: %v", v)
	}
	bia.ws.CloseNow()
	time.Sleep(100 * time.Millisecond)
	if v := ligar(t, srv, m{"nome": "bia", "convite": s.Convite()}).quero("recusado"); v["motivo"] != "repetido" {
		t.Errorf("%v", v)
	}
	de := ligar(t, srv, m{"nome": "bia", "convite": s.Convite(), "souEu": true})
	if v := de.quero("ola"); v["eu"] != s.porNome("Bia").ID {
		t.Errorf("não retomou o nome: %v", v)
	}
	dono.ws.CloseNow()
	time.Sleep(100 * time.Millisecond)
	if v := ligar(t, srv, m{"nome": "Paulo", "convite": s.Convite(), "souEu": true}).quero("recusado"); v["motivo"] != "ocupado" {
		t.Errorf("convite comum virou dono: %v", v)
	}
	if v := ligar(t, srv, m{"chave": s.Chave()}).quero("ola"); v["eu"] != ola["eu"] {
		t.Error("a chave deveria voltar para a mesma pessoa")
	}

	// Depois de reabrir o programa, o token continua valendo.
	srv.Close()
	_, srv2 := montar(t, pasta)
	if v := ligar(t, srv2, m{"token": tb}).quero("ola"); v["eu"] != tb && v["token"] != nil {
		t.Errorf("token antigo não valeu: %v", v)
	}
	b, _ := os.ReadFile(pasta + "/sala.json")
	if bytes.Contains(b, []byte(tb)) {
		t.Error("o token foi gravado aberto no disco")
	}
}

func TestPermissoes(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	dono := ligar(t, srv, m{"nome": "Paulo", "chave": s.Chave()})
	dono.quero("ola")
	bia := ligar(t, srv, m{"nome": "Bia", "convite": s.Convite()})
	bia.quero("ola")
	texto, voz := canalDe(s, false), canalDe(s, true)
	antes := s.Convite()
	for _, r := range []m{{"t": "canal.apagar", "canal": texto}, {"t": "grupo.renomear", "nome": "Invadido"}, {"t": "convite.novo"},
		{"t": "pessoa.remover", "pessoa": s.porNome("Paulo").ID}, {"t": "canal.renomear", "canal": texto, "nome": "x"}} {
		bia.manda(r)
	}
	bia.manda(m{"t": "historico", "canal": texto})
	bia.quero("historico")
	if s.Grupo() != "Concordo" || s.Convite() != antes || len(s.c.Canais) != 4 || s.c.Canais[0].Nome != "geral" {
		t.Error("quem não é dono mudou a sala")
	}

	dono.manda(m{"t": "mensagem", "canal": texto, "texto": "do dono"})
	id := bia.quero("mensagem")["mensagem"].(m)["id"]
	bia.manda(m{"t": "apagar", "canal": texto, "id": id})
	bia.manda(m{"t": "historico", "canal": texto})
	if len(bia.quero("historico")["mensagens"].([]any)) != 1 {
		t.Error("apagou a mensagem de outra pessoa")
	}

	// Sinal só passa entre quem está no mesmo canal de voz.
	dono.manda(m{"t": "voz", "canal": voz})
	v := bia.quero("sala")
	for len(v["voz"].([]any)) == 0 {
		v = bia.quero("sala")
	}
	sid := v["voz"].([]any)[0].(m)["sid"]
	bia.manda(m{"t": "sinal", "para": sid, "d": "x"})
	if dono.espera("sinal", 300*time.Millisecond) != nil {
		t.Error("sinal passou de fora do canal")
	}

	dono2 := ligar(t, srv, m{"chave": s.Chave()})
	dono2.quero("ola")
	dono2.manda(m{"t": "pessoa.remover", "pessoa": s.porNome("Bia").ID})
	bia.quero("removido")
	if s.Convite() == antes || s.porNome("Bia") != nil {
		t.Error("remover deveria trocar o convite")
	}
	if v := bia.espera("convite", 300*time.Millisecond); v != nil {
		t.Error("quem foi removido recebeu o convite novo")
	}
}

func TestMensagensNoDisco(t *testing.T) {
	t.Parallel()
	pasta := t.TempDir()
	s, srv := montar(t, pasta)
	c := ligar(t, srv, m{"nome": "Paulo", "chave": s.Chave()})
	c.quero("ola")
	canal := canalDe(s, false)
	s.mu.Lock()
	p := s.c.Pessoas[0]
	for i := range 150 {
		s.ultimo++
		x := Mensagem{ID: s.ultimo, De: p.ID, Nome: p.Nome, Texto: strings.Repeat("á", i+1), Em: agora()}
		s.msgs[canal] = append(s.msgs[canal], x)
		if err := s.anotar(canal, x); err != nil {
			t.Fatal(err)
		}
	}
	s.mu.Unlock()
	c.manda(m{"t": "apagar", "canal": canal, "id": 150})
	c.quero("apagada")
	c.manda(m{"t": "mensagem", "canal": canal, "texto": strings.Repeat("x", maxTexto+1)})
	c.manda(m{"t": "mensagem", "canal": canal, "texto": "   "})
	c.manda(m{"t": "mensagem", "canal": canal, "texto": "última"})
	c.quero("mensagem")
	srv.Close()

	// Uma queda de luz no meio da gravação deixa uma linha pela metade.
	f, _ := os.OpenFile(pasta+"/mensagens/"+canal+".jsonl", os.O_APPEND|os.O_WRONLY, 0)
	f.WriteString(`{"id":999,"texto":"cort`)
	f.Close()
	s2, srv2 := montar(t, pasta)
	c2 := ligar(t, srv2, m{"chave": s2.Chave()})
	c2.quero("ola")
	c2.manda(m{"t": "historico", "canal": canal})
	h := c2.quero("historico")
	ms := h["mensagens"].([]any)
	if len(ms) != porPagina || h["mais"] != true || ms[len(ms)-1].(m)["texto"] != "última" {
		t.Fatalf("histórico errado depois de reabrir: %d", len(ms))
	}
	total, antes := len(ms), ms[0].(m)["id"]
	for h["mais"] == true {
		c2.manda(m{"t": "historico", "canal": canal, "antes": antes})
		h = c2.quero("historico")
		ms = h["mensagens"].([]any)
		total, antes = total+len(ms), ms[0].(m)["id"]
	}
	if total != 150 { // 150 - 1 apagada + 1 nova
		t.Errorf("total %d, esperado 150", total)
	}
	c2.manda(m{"t": "mensagem", "canal": canal, "texto": "depois da queda"})
	c2.quero("mensagem")
	if x, err := lerMensagens(pasta + "/mensagens/" + canal + ".jsonl"); err != nil || x[len(x)-1].Texto != "depois da queda" {
		t.Error("a linha pela metade engoliu a mensagem seguinte")
	}
}

func TestArquivos(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	c := ligar(t, srv, m{"nome": "Paulo", "chave": s.Chave()})
	token := c.quero("ola")["token"].(string)
	enviar := func(token, nome string, b io.Reader) (*http.Response, Anexo) {
		r, _ := http.NewRequest("POST", srv.URL+"/enviar?nome="+nome, b)
		r.Header.Set("X-Token", token)
		resp, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		var a Anexo
		json.NewDecoder(resp.Body).Decode(&a)
		return resp, a
	}
	if r, _ := enviar("", "x.txt", strings.NewReader("oi")); r.StatusCode != 401 {
		t.Errorf("enviou sem token: %d", r.StatusCode)
	}
	if r, _ := enviar(token, "g.bin", io.LimitReader(zeros{}, maxArquivo+1)); r.StatusCode != 413 {
		t.Errorf("aceitou arquivo grande demais: %d", r.StatusCode)
	}
	png := append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 600)...)
	_, img := enviar(token, "..%2F..%2Fft%22o.png", bytes.NewReader(png))
	if img.Tipo != "image/png" || strings.ContainsAny(img.Nome, `/\"`) || img.Tam != int64(len(png)) {
		t.Errorf("imagem: %+v", img)
	}
	_, pagina := enviar(token, "foto.png", strings.NewReader("<html><script>alert(1)</script></html>"))
	_, svg := enviar(token, "a.svg", strings.NewReader(`<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>`))
	for _, a := range []Anexo{pagina, svg} {
		r, err := http.Get(srv.URL + "/arquivo/" + a.ID + "/x")
		if err != nil {
			t.Fatal(err)
		}
		r.Body.Close()
		if r.Header.Get("Content-Type") != "application/octet-stream" || !strings.HasPrefix(r.Header.Get("Content-Disposition"), "attachment") {
			t.Errorf("%s abriria na página: %v", a.Nome, r.Header)
		}
	}
	r, _ := http.Get(srv.URL + "/arquivo/" + img.ID + "/x")
	b, _ := io.ReadAll(r.Body)
	if !bytes.Equal(b, png) || r.Header.Get("Content-Type") != "image/png" {
		t.Error("imagem voltou diferente")
	}
	for _, ruim := range []string{"/arquivo/..%2f..%2fsala.json/x", "/arquivo/" + strings.Repeat("0", 32) + "/x", "/sala.json", "/../sala.json"} {
		if r, _ := http.Get(srv.URL + ruim); r.StatusCode != 404 {
			t.Errorf("%s respondeu %d", ruim, r.StatusCode)
		}
	}
	canal := canalDe(s, false)
	c.manda(m{"t": "mensagem", "canal": canal, "anexos": []string{img.ID, "../../x", pagina.ID}})
	x := c.quero("mensagem")["mensagem"].(m)
	if len(x["anexos"].([]any)) != 2 {
		t.Errorf("anexos: %v", x["anexos"])
	}
	c.manda(m{"t": "apagar", "canal": canal, "id": x["id"]})
	c.quero("apagada")
	if r, _ := http.Get(srv.URL + "/arquivo/" + img.ID + "/x"); r.StatusCode != 404 {
		t.Error("o arquivo continuou no ar depois de apagar a mensagem")
	}
}

type zeros struct{}

func (zeros) Read(b []byte) (int, error) { clear(b); return len(b), nil }

// Disco cheio ou pasta protegida: a sala segue, e o dono acha o motivo no registro.
func TestDiscoComDefeitoVaiParaORegistro(t *testing.T) {
	pasta := t.TempDir()
	s, srv := montar(t, pasta)
	c := ligar(t, srv, m{"chave": s.Chave(), "nome": "Dono"})
	c.quero("ola")
	canal := canalDe(s, false)
	for _, p := range []string{"sala.json.novo", "mensagens/" + canal + ".jsonl"} {
		if err := os.Mkdir(filepath.Join(pasta, p), 0o700); err != nil {
			t.Fatal(err)
		}
	}
	c.manda(m{"t": "canal.criar", "nome": "novo"})
	c.manda(m{"t": "mensagem", "canal": canal, "texto": "oi"})
	c.quero("aviso")
	c.manda(m{"t": "registro"})
	r := string(empacotar(c.quero("registro")))
	for _, quero := range []string{"não conseguiu gravar a sala: ", "não conseguiu gravar uma mensagem: "} {
		if !strings.Contains(r, quero) {
			t.Errorf("faltou %q em %s", quero, r)
		}
	}
	if strings.Contains(r, pasta) {
		t.Error("o registro mostra a pasta: ", r)
	}
}

func TestOutroSiteNaoEntra(t *testing.T) {
	t.Parallel()
	_, srv := montar(t, t.TempDir())
	_, r, err := websocket.Dial(context.Background(), strings.Replace(srv.URL, "http", "ws", 1)+"/ws", &websocket.DialOptions{HTTPHeader: http.Header{"Origin": {"https://malandro.example"}}})
	if err == nil || r == nil || r.StatusCode != 403 {
		t.Errorf("aceitou conexão de outro site: %v", err)
	}
	resp, _ := http.Get(srv.URL)
	if !strings.Contains(resp.Header.Get("Content-Security-Policy"), "script-src 'self'") {
		t.Error("sem CSP")
	}
}

func TestExcessoDeMensagens(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	c := ligar(t, srv, m{"nome": "Paulo", "chave": s.Chave()})
	c.quero("ola")
	for range 30 {
		c.manda(m{"t": "mensagem", "canal": canalDe(s, false), "texto": "oi"})
	}
	c.quero("aviso")
	s.mu.Lock()
	defer s.mu.Unlock()
	if n := len(s.msgs[canalDe(s, false)]); n > 10 {
		t.Errorf("passaram %d mensagens", n)
	}
}

// Os mesmos tipos que nuvem/worker.js reconhece.
func TestTipoPeloConteudo(t *testing.T) {
	for quero, b := range map[string]string{
		"image/avif": "\x00\x00\x00\x1cftypavif", "video/mp4": "\x00\x00\x00\x14ftypqt  ", "audio/mpeg": "\xff\xfb\x90\x64",
		"image/png": "\x89PNG\r\n\x1a\n", "image/jpeg": "\xff\xd8\xff\xe0", "text/html": "<!doctype html>", "text/plain": "oi",
	} {
		if v := tipoPeloConteudo([]byte(b)); v != quero {
			t.Errorf("%q: %s, queria %s", b, v, quero)
		}
	}
}
