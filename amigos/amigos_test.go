package amigos

import (
	"bytes"
	"context"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"strings"
	"sync"
	"testing"
	"time"
)

// quadroFalso imita o ntfy: guarda os recados e devolve um por linha.
func quadroFalso(t *testing.T) *httptest.Server {
	var mu sync.Mutex
	guardados := map[string][]string{}
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.Method == http.MethodPost {
			b, _ := io.ReadAll(r.Body)
			guardados[r.URL.Path] = append(guardados[r.URL.Path], string(b))
			return
		}
		fmt.Fprintln(w, `{"event":"open"}`)
		for _, m := range guardados[strings.TrimSuffix(r.URL.Path, "/json")] {
			fmt.Fprintf(w, "{\"event\":\"message\",\"message\":%q}\n", m)
		}
	}))
	t.Cleanup(s.Close)
	return s
}

func testarQuadro(t *testing.T, url string) {
	ctx := context.Background()
	g := Grupo{Nome: "Concordo", Segredo: NovoSegredo(), Quadro: url}
	if _, err := g.Procurar(ctx); !errors.Is(err, ErrSemRecado) {
		t.Fatalf("quadro vazio: %v", err)
	}
	agora := time.Now().UnixMilli()
	for i, e := range []string{"https://a.trycloudflare.com", "https://b.trycloudflare.com"} {
		if err := g.Publicar(ctx, Recado{Endereco: e, Grupo: "Concordo", Em: agora + int64(i)}); err != nil {
			t.Fatal(err)
		}
	}
	// Um recado velho repetido e lixo de estranhos não valem.
	g.Publicar(ctx, Recado{Endereco: "https://velho.example", Em: agora - 5000})
	http.Post(g.endereco(), "text/plain", strings.NewReader("oi"))
	http.Post(g.endereco(), "text/plain", strings.NewReader(base64.RawStdEncoding.EncodeToString(make([]byte, 80))))
	time.Sleep(300 * time.Millisecond) // o ntfy grava em lote
	r, err := g.Procurar(ctx)
	if err != nil || r.Endereco != "https://b.trycloudflare.com" {
		t.Fatalf("%+v %v", r, err)
	}
	// O quadro não vê o endereço nem o nome do grupo.
	resp, _ := http.Get(g.endereco() + "/json?poll=1&since=all")
	b, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if bytes.Contains(b, []byte("trycloudflare")) || bytes.Contains(b, []byte("Concordo")) {
		t.Error("o recado foi publicado aberto")
	}
	outro := Grupo{Segredo: NovoSegredo(), Quadro: url}
	if _, err := outro.Procurar(ctx); !errors.Is(err, ErrSemRecado) {
		t.Errorf("outro grupo achou a sala: %v", err)
	}
	g.Publicar(ctx, Recado{Endereco: "http://malandro.example", Em: agora + 10})
	time.Sleep(300 * time.Millisecond)
	if r, _ := g.Procurar(ctx); r.Endereco != "https://b.trycloudflare.com" {
		t.Errorf("aceitou endereço sem https: %v", r)
	}
}

func TestQuadro(t *testing.T) { testarQuadro(t, quadroFalso(t).URL) }

// Com o servidor ntfy de verdade: NTFY=caminho go test ./amigos
func TestQuadroNtfy(t *testing.T) {
	exe := os.Getenv("NTFY")
	if exe == "" {
		t.Skip("sem NTFY")
	}
	dir := t.TempDir()
	c := exec.Command(exe, "serve", "--listen-http", "127.0.0.1:8791", "--cache-file", dir+"/cache.db", "--config", os.DevNull)
	if err := c.Start(); err != nil {
		t.Fatal(err)
	}
	defer func() { c.Process.Kill(); c.Wait() }()
	for range 50 {
		if r, err := http.Get("http://127.0.0.1:8791/v1/health"); err == nil {
			r.Body.Close()
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	testarQuadro(t, "http://127.0.0.1:8791")
}

func TestGrupoNoPrograma(t *testing.T) {
	prog := bytes.Repeat([]byte("MZprograma"), 20000)
	g := Grupo{Nome: "Concordo dos Cria", Segredo: NovoSegredo(), Quadro: QuadroPadrao}
	b, err := Juntar(prog, g)
	if err != nil {
		t.Fatal(err)
	}
	if v, ok := Ler(bytes.NewReader(b), int64(len(b))); !ok || v != g || !bytes.HasPrefix(b, prog) {
		t.Fatalf("%+v %v", v, ok)
	}
	g2 := Grupo{Nome: "Outro", Segredo: NovoSegredo()}
	c, _ := Juntar(b, g2)
	if v, ok := Ler(bytes.NewReader(c), int64(len(c))); !ok || v != g2 || len(c) > len(b) {
		t.Error("trocar o grupo deveria substituir, não empilhar")
	}
	for _, ruim := range [][]byte{nil, prog, []byte("RESENHA-AMIGOS-1"), append([]byte{255, 255, 255, 255}, marca...), b[:len(b)-1]} {
		if _, ok := Ler(bytes.NewReader(ruim), int64(len(ruim))); ok {
			t.Error("achou grupo onde não há")
		}
	}
}

func salaFalsa(t *testing.T, nome string) *httptest.Server {
	s := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path == "/saude" {
			io.WriteString(w, "resenha")
			return
		}
		fmt.Fprintf(w, "%s host=%s origem=%s", nome, r.Host, r.Header.Get("Origin"))
	}))
	t.Cleanup(s.Close)
	return s
}

func TestPonte(t *testing.T) {
	g := Grupo{Segredo: NovoSegredo(), Quadro: quadroFalso(t).URL}
	a, b := salaFalsa(t, "A"), salaFalsa(t, "B")
	p := NovaPonte(g, "")
	srv := httptest.NewServer(p)
	defer srv.Close()
	p.propria = strings.Replace(srv.URL, "127.0.0.1", "localhost", 1)
	ctx := context.Background()
	pedir := func(host, origem string) (int, string) {
		r, _ := http.NewRequest("GET", srv.URL+"/x", nil)
		r.Host = host
		if origem != "" {
			r.Header.Set("Origin", origem)
		}
		resp, err := http.DefaultClient.Do(r)
		if err != nil {
			t.Fatal(err)
		}
		defer resp.Body.Close()
		c, _ := io.ReadAll(resp.Body)
		return resp.StatusCode, string(c)
	}
	meu := strings.TrimPrefix(p.propria, "http://")
	if _, err := p.Achar(ctx); !errors.Is(err, ErrFechada) {
		t.Fatalf("sem recado: %v", err)
	}
	g.Publicar(ctx, Recado{Endereco: a.URL, Em: 1})
	if _, err := p.Achar(ctx); err != nil {
		t.Fatal(err)
	}
	if cod, c := pedir(meu, p.propria); cod != 200 || c != "A host="+strings.TrimPrefix(a.URL, "http://")+" origem="+a.URL {
		t.Errorf("%d %q", cod, c)
	}
	for _, x := range [][2]string{{meu, "https://malandro.example"}, {"malandro.example", ""}, {"127.0.0.1:1", ""}} {
		if cod, _ := pedir(x[0], x[1]); cod != 403 {
			t.Errorf("deixou passar %v: %d", x, cod)
		}
	}
	// A sala cai e volta em outro endereço: a ponte acha sozinha.
	a.Close()
	g.Publicar(ctx, Recado{Endereco: b.URL, Em: 2})
	ok := false
	for range 30 {
		if _, c := pedir(meu, ""); strings.HasPrefix(c, "B ") {
			ok = true
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	if !ok {
		t.Error("não achou o endereço novo")
	}
	// A página deixa um pedido aberto, que diz quando a janela fechou.
	if abriu, _ := p.Pagina(); abriu {
		t.Error("nenhuma página abriu ainda")
	}
	c2, solta := context.WithCancel(ctx)
	r, _ := http.NewRequestWithContext(c2, "GET", srv.URL+"/app/vivo", nil)
	r.Host = meu
	resp, err := http.DefaultClient.Do(r)
	if err != nil {
		t.Fatal(err)
	}
	if abriu, f := p.Pagina(); !abriu || f != 0 {
		t.Error("página aberta", abriu, f)
	}
	solta()
	resp.Body.Close()
	for range 40 {
		if _, f := p.Pagina(); f > 0 {
			break
		}
		time.Sleep(25 * time.Millisecond)
	}
	if abriu, f := p.Pagina(); !abriu || f == 0 {
		t.Error("página fechada", abriu, f)
	}
	b.Close()
	if cod, c := pedir(meu, ""); cod != 502 {
		t.Error(cod, c)
	}
	l1, porta, err := g.Escutar()
	l2, outra, err2 := g.Escutar()
	if err != nil || err2 != nil || outra != porta+1 {
		t.Error(porta, outra, err, err2)
	}
	l1.Close()
	l2.Close()
	g.Publicar(ctx, Recado{Em: 3})
	if _, err := p.Achar(ctx); !errors.Is(err, ErrFechada) {
		t.Errorf("sala fechada: %v", err)
	}
}

// O dono com a hora ou o fuso errado não pode sumir para os amigos.
func TestRelogioErrado(t *testing.T) {
	g := Grupo{Segredo: NovoSegredo(), Quadro: quadroFalso(t).URL}
	dono := g.DoDono(NovoSegredo())
	g.Publica = dono.Publica
	for _, h := range []time.Duration{-24 * time.Hour, -time.Hour, 3 * time.Hour, 24 * time.Hour} {
		quando := time.Now().Add(h).UnixMilli()
		if err := dono.Publicar(context.Background(), Recado{Endereco: "https://a.exemplo", Em: quando}); err != nil {
			t.Fatal(err)
		}
		if r, err := g.Procurar(context.Background()); err != nil || r.Em != quando {
			t.Errorf("relógio %v: %v %v", h, r, err)
		}
	}
}
