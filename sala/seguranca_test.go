package sala

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"concordo/amigos"

	"github.com/coder/websocket"
)

// Testes de quem quer estragar a sala. O relatório que os motivou está em
// testes/relatorios/seguranca.md.

func provaDe(senha string) string { return resumo("teste/" + senha) }

func mandarArquivo(t *testing.T, srv *httptest.Server, token any, nome string, b []byte) (int, Anexo) {
	t.Helper()
	r, _ := http.NewRequest("POST", srv.URL+"/enviar?nome="+nome, strings.NewReader(string(b)))
	r.Header.Set("X-Token", fmt.Sprint(token))
	resp, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var a Anexo
	json.NewDecoder(resp.Body).Decode(&a)
	return resp.StatusCode, a
}

func existe(t *testing.T, srv *httptest.Server, id string) bool {
	t.Helper()
	r, err := http.Get(srv.URL + "/arquivo/" + id + "/x")
	if err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	return r.StatusCode == http.StatusOK
}

// pronto espera a sala tratar tudo o que o cliente mandou até aqui.
func (c *cliente) pronto(s *Sala) {
	c.t.Helper()
	c.manda(m{"t": "historico", "canal": canalDe(s, false)})
	c.quero("historico")
}

func criar(t *testing.T, s *Sala, srv *httptest.Server, nome, senha string) (*cliente, m) {
	t.Helper()
	c := ligar(t, srv, m{"modo": "criar", "nome": nome, "prova": provaDe(senha), "convite": s.Convite(), "aparelho": "aparelho-de-" + nome + "-0123456789"})
	return c, c.quero("ola")
}

var umPNG = append([]byte("\x89PNG\r\n\x1a\n"), make([]byte, 5000)...)

// ---- Falhas que existiram e foram corrigidas ----

func TestSegurancaArquivoDeOutroPorMensagem(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	paulo, ola := criar(t, s, srv, "Paulo", "a1")
	bia, _ := criar(t, s, srv, "Bia", "b1")
	canal := canalDe(s, false)
	_, a := mandarArquivo(t, srv, ola["token"], "contrato.pdf", []byte("%PDF importante"))
	paulo.manda(m{"t": "mensagem", "canal": canal, "texto": "olhem", "anexos": []string{a.ID}})
	bia.quero("mensagem")
	bia.manda(m{"t": "mensagem", "canal": canal, "texto": "x", "anexos": []string{a.ID}})
	id := bia.quero("mensagem")["mensagem"].(m)["id"]
	bia.manda(m{"t": "apagar", "canal": canal, "id": id})
	bia.pronto(s)
	if !existe(t, srv, a.ID) {
		t.Error("Bia apagou o arquivo que Paulo mandou")
	}
}

func TestSegurancaFotoDeOutro(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	paulo, ola := criar(t, s, srv, "Paulo", "a1")
	bia, _ := criar(t, s, srv, "Bia", "b1")
	_, a := mandarArquivo(t, srv, ola["token"], "foto.png", umPNG)
	paulo.manda(m{"t": "perfil", "nome": "Paulo", "foto": a.ID})
	paulo.pronto(s)
	bia.manda(m{"t": "perfil", "nome": "Bia", "foto": a.ID}) // o número está na lista de pessoas
	bia.manda(m{"t": "perfil", "nome": "Bia", "foto": ""})
	bia.pronto(s)
	if !existe(t, srv, a.ID) {
		t.Error("Bia apagou a foto de Paulo")
	}
}

func TestSegurancaContaDoDiscoNegativa(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	bia, ola := criar(t, s, srv, "Bia", "b1")
	canal := canalDe(s, false)
	_, a := mandarArquivo(t, srv, ola["token"], "x.png", umPNG)
	ids := strings.Split(strings.Repeat(a.ID+" ", maxAnexos), " ")[:maxAnexos]
	bia.manda(m{"t": "mensagem", "canal": canal, "anexos": ids})
	id := bia.quero("mensagem")["mensagem"].(m)["id"]
	bia.manda(m{"t": "apagar", "canal": canal, "id": id})
	bia.pronto(s)
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.disco < 0 {
		t.Errorf("a sala acha que os arquivos ocupam %d bytes", s.disco)
	}
}

// Quem tem o programa dos amigos (até quem já foi removido) tem a mesma chave que cifra o
// recado, então consegue mandar os outros para uma sala falsa.
func TestSegurancaRecadoForjado(t *testing.T) {
	t.Parallel()
	var mu sync.Mutex
	var linhas []string
	quadro := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.Method == http.MethodPost {
			b, _ := io.ReadAll(r.Body)
			l, _ := json.Marshal(m{"event": "message", "message": string(b)})
			linhas = append(linhas, string(l))
			return
		}
		io.WriteString(w, strings.Join(linhas, "\n"))
	}))
	defer quadro.Close()
	s, _ := montar(t, t.TempDir())
	prog, err := amigos.Juntar([]byte("programa"), s.Amigos(quadro.URL))
	if err != nil {
		t.Fatal(err)
	}
	amigo, ok := amigos.Ler(strings.NewReader(string(prog)), int64(len(prog)))
	if !ok {
		t.Fatal("o programa não abriu")
	}
	ctx := context.Background()
	falso := amigo.Publicar(ctx, amigos.Recado{Endereco: "https://sala-falsa.exemplo", Grupo: "Concordo", Em: 1 << 52})
	verdadeiro := s.Amigos(quadro.URL).Publicar(ctx, amigos.Recado{Endereco: "https://sala-do-dono.exemplo", Grupo: "Concordo", Em: time.Now().UnixMilli()})
	if falso != nil || verdadeiro != nil {
		t.Fatal(falso, verdadeiro)
	}
	if r, _ := amigo.Procurar(ctx); r.Endereco != "https://sala-do-dono.exemplo" {
		t.Errorf("o programa dos amigos iria para %s", r.Endereco)
	}
}

func TestSegurancaSalDaPrimeiraVez(t *testing.T) {
	t.Parallel()
	pasta := t.TempDir()
	sal := func(srv *httptest.Server) any {
		r, err := http.Get(srv.URL + "/entrada")
		if err != nil {
			t.Fatal(err)
		}
		defer r.Body.Close()
		var v m
		json.NewDecoder(r.Body).Decode(&v)
		return v["sal"]
	}
	_, srv := montar(t, pasta)
	antes := sal(srv)
	_, srv2 := montar(t, pasta)
	if depois := sal(srv2); antes == "" || antes != depois {
		t.Errorf("sal na primeira vez %q, depois de reabrir %q", antes, depois)
	}
}

func TestSegurancaTrocarSenhaDerrubaQuemEstaDentro(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	bia, _ := criar(t, s, srv, "Bia", "b1")
	intruso := ligar(t, srv, m{"modo": "conta", "nome": "Bia", "prova": provaDe("b1")})
	intruso.quero("ola")
	bia.manda(m{"t": "conta.senha", "provaAtual": provaDe("b1"), "prova": provaDe("b2")})
	if v := bia.quero("conta"); v["erro"] != nil {
		t.Fatal(v)
	}
	bia.manda(m{"t": "mensagem", "canal": canalDe(s, false), "texto": "agora é só minha"})
	if v := intruso.espera("mensagem", time.Second); v != nil {
		t.Error("o aparelho antigo ainda recebe mensagens: ", v["mensagem"])
	}
}

func TestSegurancaTravaDeSenhaContraOutro(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	s.MudarLivre(false)
	bia, _ := criar(t, s, srv, "Bia", "b1")
	var g sync.WaitGroup
	for range errosLivres {
		c := ligar(t, srv, m{"modo": "conta", "nome": "Bia", "prova": provaDe("chute"), "aparelho": "aparelho-do-chato-0123456789"})
		g.Go(func() { c.espera("recusado", 3*time.Second) })
	}
	g.Wait()
	if v := ligar(t, srv, m{"modo": "conta", "nome": "Bia", "prova": provaDe("b1"), "aparelho": "aparelho-de-Bia-0123456789"}); v.espera("ola", 2*time.Second) == nil {
		t.Error("Bia não entra com a senha certa nem no aparelho de sempre")
	}
	bia.manda(m{"t": "conta.senha", "provaAtual": provaDe("b1"), "prova": provaDe("b2")})
	if v := bia.quero("conta"); v["erro"] != nil {
		t.Error("Bia, já dentro, não consegue trocar a senha: ", v["erro"])
	}
}

func TestSegurancaVezGigante(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	paulo, _ := criar(t, s, srv, "Paulo", "a1")
	bia, _ := criar(t, s, srv, "Bia", "b1")
	bia.manda(m{"t": "voz", "canal": canalDe(s, true), "vez": strings.Repeat("x", 200<<10)})
	for {
		v := paulo.quero("sala")
		if vs := v["voz"].([]any); len(vs) > 0 {
			if n := len(vs[0].(m)["vez"].(string)); n > 64 {
				t.Errorf("cada mudança na sala agora manda %d KB para cada pessoa", n>>10)
			}
			return
		}
	}
}

func TestSegurancaSinaisGuardadosEnchemMemoria(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	paulo, ola := criar(t, s, srv, "Paulo", "a1")
	bia, _ := criar(t, s, srv, "Bia", "b1")
	voz := canalDe(s, true)
	paulo.manda(m{"t": "voz", "canal": voz})
	bia.manda(m{"t": "voz", "canal": voz})
	paulo.pronto(s)
	bia.pronto(s)
	paulo.ws.CloseNow()
	time.Sleep(200 * time.Millisecond)
	for range 100 {
		bia.manda(m{"t": "sinal", "para": ola["sid"], "d": strings.Repeat("x", 200<<10)})
	}
	bia.pronto(s)
	s.mu.Lock()
	defer s.mu.Unlock()
	n := 0
	for _, b := range s.conexoes[ola["sid"].(string)].guardados {
		n += len(b)
	}
	if n > 4<<20 {
		t.Errorf("%d MB na memória para uma pessoa que caiu", n>>20)
	}
}

func TestSegurancaRemovidoAindaMexe(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	dono := ligar(t, srv, m{"nome": "Paulo", "chave": s.Chave()})
	dono.quero("ola")
	bia, ola := criar(t, s, srv, "Bia", "b1")
	dono.manda(m{"t": "pessoa.remover", "pessoa": ola["eu"]})
	bia.quero("removido")
	bia.manda(m{"t": "mensagem", "canal": canalDe(s, false), "texto": "tchau, otários"})
	bia.manda(m{"t": "canal.criar", "nome": "invadido"})
	if v := dono.espera("mensagem", 700*time.Millisecond); v != nil {
		t.Error("quem foi removido escreveu na sala: ", v["mensagem"])
	}
}

// Um site malicioso pode apontar o próprio nome para 127.0.0.1 (DNS rebinding) e conversar
// com a sala aberta neste PC. Com a entrada livre, entra sem saber o endereço público.
func TestSegurancaHostEstranho(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	s.PorEndereco("https://sorteado.trycloudflare.com")
	porta := srv.Listener.Addr().(*net.TCPAddr).Port
	site := fmt.Sprintf("site-malicioso.exemplo:%d", porta)
	h := &http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, rede, _ string) (net.Conn, error) {
		return (&net.Dialer{}).DialContext(ctx, rede, srv.Listener.Addr().String())
	}}}
	ws, _, err := websocket.Dial(context.Background(), "ws://"+site+"/ws", &websocket.DialOptions{HTTPClient: h, HTTPHeader: http.Header{"Origin": {"http://" + site}}})
	if err != nil {
		return
	}
	defer ws.CloseNow()
	c := &cliente{t, ws}
	c.manda(m{"t": "entrar"})
	if v := c.espera("ola", 2*time.Second); v != nil {
		t.Errorf("o site entrou na sala e recebeu o convite %v", v["convite"])
	}
}

func TestSegurancaNomeQueParecIgual(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	ligar(t, srv, m{"nome": "João", "chave": s.Chave()}).quero("ola")
	for qual, nome := range map[string]string{"ligador invisível": "Jo\u200dão", "til separado": "Joa\u0303o", "branco invisível no fim": "João\u3164"} {
		if ligar(t, srv, m{"modo": "criar", "nome": nome, "prova": provaDe("x")}).espera("ola", time.Second) != nil {
			t.Errorf("%s: outra pessoa entrou com o nome do dono", qual)
		}
	}
}

func TestSegurancaMensagemApagadaSaiDoDisco(t *testing.T) {
	t.Parallel()
	pasta := t.TempDir()
	s, srv := montar(t, pasta)
	bia, _ := criar(t, s, srv, "Bia", "b1")
	canal := canalDe(s, false)
	bia.manda(m{"t": "mensagem", "canal": canal, "texto": "mandei no grupo errado"})
	id := bia.quero("mensagem")["mensagem"].(m)["id"]
	bia.manda(m{"t": "apagar", "canal": canal, "id": id})
	bia.quero("apagada")
	srv.Close()
	montar(t, pasta) // nem reabrindo a sala
	if b, _ := os.ReadFile(pasta + "/mensagens/" + canal + ".jsonl"); strings.Contains(string(b), "grupo errado") {
		t.Error("a mensagem apagada ainda está no disco")
	}
}

func TestSegurancaSalaCheiaDeUmaVez(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	for i := range maxPessoas {
		c := ligar(t, srv, m{"nome": fmt.Sprint("robô ", i), "aparelho": "o-mesmo-aparelho-0123456789"})
		if c.espera("ola", 3*time.Second) == nil {
			return // a sala freou
		}
		c.ws.CloseNow()
	}
	if v := ligar(t, srv, m{"modo": "criar", "nome": "Bia", "prova": provaDe("b1"), "convite": s.Convite()}).espera("recusado", 2*time.Second); v != nil {
		t.Errorf("Bia, com convite, foi recusada: %v", v["motivo"])
	}
}

func TestSegurancaRegistroSemEndereco(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	var fio *net.TCPConn
	h := &http.Client{Transport: &http.Transport{DialContext: func(ctx context.Context, rede, e string) (net.Conn, error) {
		c, err := (&net.Dialer{}).DialContext(ctx, rede, e)
		if err == nil {
			fio = c.(*net.TCPConn)
		}
		return c, err
	}}}
	ws, _, err := websocket.Dial(context.Background(), strings.Replace(srv.URL, "http", "ws", 1)+"/ws", &websocket.DialOptions{HTTPClient: h})
	if err != nil {
		t.Fatal(err)
	}
	c := &cliente{t, ws}
	c.manda(m{"t": "entrar", "nome": "Bia"})
	c.quero("ola")
	fio.SetLinger(0) // queda seca, como um cabo puxado
	fio.Close()
	time.Sleep(300 * time.Millisecond)
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, a := range s.registro {
		if strings.Contains(a.Texto, "127.0.0.1") {
			t.Error("no registro: ", a.Texto)
		}
	}
}

// ---- Proteções que funcionam e precisam continuar ----

// O número da conexão aparece para todos na lista da voz; só o dono dele pode usá-lo.
func TestSegurancaLugarNaVozNaoSeRouba(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	paulo, ola := criar(t, s, srv, "Paulo", "a1")
	voz, sid := canalDe(s, true), ola["sid"].(string)
	paulo.manda(m{"t": "voz", "canal": voz})
	paulo.pronto(s)
	bia := ligar(t, srv, m{"modo": "criar", "nome": "Bia", "prova": provaDe("b1"), "sid": sid})
	o := bia.quero("ola")
	if o["sid"] == sid || o["naVoz"] == true {
		t.Error("Bia ficou com o lugar de Paulo")
	}
	bia.manda(m{"t": "voz", "canal": voz})
	bia.pronto(s)

	// Paulo cai: o que mandam para ele fica guardado e só ele recebe.
	paulo.ws.CloseNow()
	time.Sleep(200 * time.Millisecond)
	bia.manda(m{"t": "sinal", "para": sid, "d": "segredo"})
	bia.pronto(s)
	edu := ligar(t, srv, m{"nome": "Edu", "sid": sid})
	if edu.quero("ola")["naVoz"] == true || edu.espera("sinal", 400*time.Millisecond) != nil {
		t.Error("Edu recebeu os sinais de Paulo")
	}
	volta := ligar(t, srv, m{"token": ola["token"], "sid": sid})
	if v := volta.quero("ola"); v["sid"] != sid || v["naVoz"] != true {
		t.Error("Paulo não retomou o lugar: ", v["sid"], v["naVoz"])
	}
	if v := volta.quero("sinal"); v["d"] != "segredo" {
		t.Error(v)
	}
	for _, ruim := range []string{sid[:31], sid + "0", strings.Repeat("0", 32), sid[:16] + strings.Repeat("0", 16)} {
		if s.meuSID(ruim, s.porNome("Paulo")) {
			t.Error("aceitou o número inventado ", ruim)
		}
	}
}

func TestSegurancaRemovidoNaoVoltaPeloLugarGuardado(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	dono := ligar(t, srv, m{"nome": "Paulo", "chave": s.Chave()})
	dono.quero("ola")
	bia, ola := criar(t, s, srv, "Bia", "b1")
	bia.manda(m{"t": "voz", "canal": canalDe(s, true)})
	bia.pronto(s)
	bia.ws.CloseNow()
	time.Sleep(200 * time.Millisecond)
	dono.manda(m{"t": "pessoa.remover", "pessoa": ola["eu"]})
	dono.pronto(s)
	ap := "aparelho-de-Bia-0123456789"
	for qual, e := range map[string]m{
		"token e lugar": {"token": ola["token"], "sid": ola["sid"], "aparelho": ap},
		"outro nome":    {"nome": "Outra", "convite": s.Convite(), "aparelho": ap},
		"programa":      {"nome": "Outra", "passe": s.c.Segredo, "aparelho": ap},
		"senha":         {"modo": "conta", "nome": "Bia", "prova": provaDe("b1")},
		"convite velho": {"nome": "Outra", "convite": ola["convite"]},
	} {
		if v := ligar(t, srv, e).espera("recusado", 3*time.Second); v == nil {
			t.Errorf("%s: voltou para a sala", qual)
		}
	}
	if st, _ := mandarArquivo(t, srv, ola["token"], "x", []byte("x")); st != http.StatusUnauthorized {
		t.Error("removida, ainda manda arquivo: ", st)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.conexoes) != 1 {
		t.Errorf("sobraram %d conexões", len(s.conexoes))
	}
}

func TestSegurancaSenha(t *testing.T) {
	t.Parallel()
	pasta := t.TempDir()
	s, srv := montar(t, pasta)
	bia, ola := criar(t, s, srv, "Bia", "b1")
	caio, _ := criar(t, s, srv, "Caio", "c1")
	id := ola["eu"].(string)

	// Só o dono cria senha provisória, e ninguém cria para o dono.
	caio.manda(m{"t": "conta.nova", "pessoa": id, "prova": provaDe("invadida")})
	caio.pronto(s)
	if !confere(s.pessoa(id).Conta, provaDe("b1")) {
		t.Error("Caio trocou a senha de Bia")
	}
	// Quem achou o aparelho aberto não troca a senha sem saber a atual.
	for _, atual := range []string{"", provaDe("chute")} {
		bia.manda(m{"t": "conta.senha", "provaAtual": atual, "prova": provaDe("b2")})
		if bia.quero("conta")["erro"] != "senha" {
			t.Error("trocou a senha sem a atual")
		}
	}
	// O que não é uma prova não vira conta: uma página velha mandaria a senha aberta.
	for _, ruim := range []string{"", "gato-azul-7", strings.Repeat("A", 64), strings.Repeat("a", 65)} {
		if v := ligar(t, srv, m{"modo": "criar", "nome": "Duda", "prova": ruim}).quero("recusado"); v["motivo"] != "fraca" {
			t.Errorf("aceitou a prova %q: %v", ruim, v)
		}
	}
	if s.porNome("Duda") != nil {
		t.Error("sobrou uma pessoa de uma conta recusada")
	}
	b, _ := os.ReadFile(pasta + "/sala.json")
	for _, x := range []string{provaDe("b1"), ola["token"].(string)} {
		if strings.Contains(string(b), x) {
			t.Error("sala.json guarda algo que serve para entrar na conta")
		}
	}
	if confere("", provaDe("b1")) || confere("v1$$", "") || confere(resumo("x"), "x") {
		t.Error("conta vazia ou estragada aceitou senha")
	}
}

// Nada que alguém mande pode abrir como página no endereço da sala.
func TestSegurancaArquivoNaoViraPagina(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	_, ola := criar(t, s, srv, "Bia", "b1")
	for nome, b := range map[string]string{"a.html": "<html><script>alert(1)</script>", "a.svg": `<svg xmlns="http://www.w3.org/2000/svg"><script>1</script></svg>`,
		"a.js": "alert(1)", "a.png": "<script>1</script>", "a.pdf": "%PDF-1.7", "a\r\nX-Mau: 1.txt": "oi"} {
		r, _ := http.NewRequest("POST", srv.URL+"/enviar", strings.NewReader(b))
		q := r.URL.Query()
		q.Set("nome", nome)
		r.URL.RawQuery = q.Encode()
		r.Header.Set("X-Token", ola["token"].(string))
		resp, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		var a Anexo
		json.NewDecoder(resp.Body).Decode(&a)
		resp.Body.Close()
		g, err := http.Get(srv.URL + "/arquivo/" + a.ID + "/" + "x.html")
		if err != nil {
			t.Fatal(err)
		}
		g.Body.Close()
		h := g.Header
		if h.Get("Content-Type") != "application/octet-stream" || !strings.HasPrefix(h.Get("Content-Disposition"), "attachment") || h.Get("X-Content-Type-Options") != "nosniff" ||
			h.Get("Content-Security-Policy") != "default-src 'none'; sandbox" || h.Get("X-Mau") != "" {
			t.Errorf("%q: %v", nome, h)
		}
	}
	for _, id := range []string{"..", "%2e%2e%2f%2e%2e", strings.Repeat("0", 32), "../../sala.json"} {
		if r, err := http.Get(srv.URL + "/arquivo/" + id + "/sala.json"); err != nil || r.StatusCode == http.StatusOK && !strings.Contains(r.Header.Get("Content-Type"), "html") {
			t.Errorf("%s: %v %v", id, r, err)
		}
	}
}

func TestSegurancaPaginaSoRodaCodigoDaSala(t *testing.T) {
	t.Parallel()
	_, srv := montar(t, t.TempDir())
	r, err := http.Get(srv.URL + "/")
	if err != nil {
		t.Fatal(err)
	}
	r.Body.Close()
	csp := r.Header.Get("Content-Security-Policy")
	for _, tem := range []string{"default-src 'none'", "script-src 'self' 'wasm-unsafe-eval';", "base-uri 'none'", "form-action 'none'", "frame-ancestors 'none'"} {
		if !strings.Contains(csp, tem) {
			t.Error("falta na CSP: ", tem)
		}
	}
	if strings.Contains(csp, "unsafe-inline") || strings.Contains(csp, "'unsafe-eval'") || strings.Contains(csp, "https:") {
		t.Error("CSP frouxa: ", csp)
	}
}
