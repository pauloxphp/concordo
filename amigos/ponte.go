package amigos

import (
	"context"
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"sync"
	"sync/atomic"
	"time"
)

// Ponte é um servidor que só este PC alcança e que repassa tudo para a sala.
// Com ela a página tem sempre o mesmo endereço (localhost), então o navegador
// lembra o nome e as permissões; e, se a sala mudar de endereço no meio, a ponte
// acha o novo sem a pessoa perceber.
type Ponte struct {
	grupo   Grupo
	propria string // http://localhost:porta
	alvo    atomic.Pointer[url.URL]
	procura sync.Mutex
	ultima  time.Time

	mu      sync.Mutex
	paginas int
	abriu   bool
	desde   time.Time // de quando não há nenhuma página aberta
}

func NovaPonte(g Grupo, propria string) *Ponte {
	return &Ponte{grupo: g, propria: propria, desde: time.Now()}
}

// Achar procura a sala e confere se ela responde. ErrFechada = não está no ar.
func (p *Ponte) Achar(ctx context.Context) (Recado, error) {
	p.procura.Lock()
	defer p.procura.Unlock()
	if e := p.grupo.Endereco; e != "" { // na nuvem o endereço não muda
		u, err := url.Parse(e)
		if err != nil {
			return Recado{}, err
		}
		p.alvo.Store(u)
		if !responde(ctx, u) {
			return Recado{}, ErrFechada
		}
		return Recado{Endereco: e, Grupo: p.grupo.Nome}, nil
	}
	r, err := p.grupo.Procurar(ctx)
	if errors.Is(err, ErrSemRecado) || err == nil && r.Endereco == "" {
		return r, ErrFechada
	}
	if err != nil {
		return r, err
	}
	u, err := url.Parse(r.Endereco)
	if err != nil {
		return r, err
	}
	if !responde(ctx, u) {
		return r, ErrFechada // o PC do dono desligou sem avisar
	}
	p.alvo.Store(u)
	return r, nil
}

var ErrFechada = errors.New("a sala está fechada")

func responde(ctx context.Context, u *url.URL) bool {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.JoinPath("saude").String(), nil)
	if err != nil {
		return false
	}
	req.Header.Set("User-Agent", agente)
	resp, err := cliente.Do(req)
	if err != nil {
		return false
	}
	defer resp.Body.Close()
	b := make([]byte, 16)
	n, _ := resp.Body.Read(b)
	return resp.StatusCode == http.StatusOK && string(b[:n]) == Presente
}

// Pagina diz se a janela já abriu alguma vez e há quanto tempo está fechada.
func (p *Ponte) Pagina() (abriu bool, fechada time.Duration) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.paginas > 0 {
		return true, 0
	}
	return p.abriu, time.Since(p.desde)
}

// vivo é um pedido que a página deixa aberto: quando cai, a janela fechou.
func (p *Ponte) vivo(w http.ResponseWriter, r *http.Request) {
	contar := func(n int) {
		p.mu.Lock()
		defer p.mu.Unlock()
		p.paginas += n
		p.abriu, p.desde = true, time.Now()
	}
	contar(1)
	defer contar(-1)
	w.WriteHeader(http.StatusOK)
	http.NewResponseController(w).Flush()
	<-r.Context().Done()
}

func (p *Ponte) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	// Outra página aberta no navegador não pode usar a ponte.
	if o := r.Header.Get("Origin"); o != "" && o != p.propria || "http://"+r.Host != p.propria {
		http.Error(w, "Endereço não permitido.", http.StatusForbidden)
		return
	}
	if r.URL.Path == "/app/vivo" {
		p.vivo(w, r)
		return
	}
	alvo := p.alvo.Load()
	if alvo == nil {
		p.perdeu()
		p.semSala(w, r)
		return
	}
	(&httputil.ReverseProxy{
		Rewrite: func(x *httputil.ProxyRequest) {
			x.SetURL(alvo) // também troca o Host
			if x.In.Header.Get("Origin") != "" {
				x.Out.Header.Set("Origin", alvo.Scheme+"://"+alvo.Host)
			}
		},
		ModifyResponse: func(resp *http.Response) error {
			if resp.StatusCode >= 502 && resp.StatusCode <= 530 { // o túnel respondeu, mas não há sala atrás
				return errors.New("o túnel respondeu " + resp.Status)
			}
			return nil
		},
		ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			if !errors.Is(err, context.Canceled) {
				log.Print("ponte: ", err)
				p.perdeu()
			}
			p.semSala(w, r)
		},
	}).ServeHTTP(w, r)
	if r.URL.Path == "/ws" {
		p.perdeu() // se a conversa caiu porque a sala mudou de lugar, já procura
	}
}

const paginaFechada = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Concordo</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#14181c;color:#e8ebed;font:17px "Segoe UI",sans-serif;text-align:center}</style>
<p>A sala está fechada agora.<br>Ela abre sozinha aqui quando voltar.</p>
<script>fetch('/app/vivo').catch(()=>{});setInterval(()=>fetch('/saude').then(r=>{if(r.ok)location.reload()}).catch(()=>{}),6000)</script></html>`

func (p *Ponte) semSala(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/" {
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.WriteHeader(http.StatusBadGateway)
		io.WriteString(w, paginaFechada)
		return
	}
	http.Error(w, "A sala está fechada.", http.StatusBadGateway)
}

// perdeu procura a sala de novo, no máximo a cada 5 segundos.
func (p *Ponte) perdeu() {
	p.mu.Lock()
	cedo := time.Since(p.ultima) < 5*time.Second
	if !cedo {
		p.ultima = time.Now()
	}
	p.mu.Unlock()
	if cedo {
		return
	}
	go func() {
		ctx, fim := context.WithTimeout(context.Background(), 30*time.Second)
		defer fim()
		if _, err := p.Achar(ctx); err != nil {
			log.Print("procurando a sala: ", err)
		}
	}()
}

// Escutar abre a porta da ponte: sempre a mesma para cada grupo, porque o
// navegador guarda o nome da pessoa por endereço.
func (g Grupo) Escutar() (net.Listener, int, error) {
	h := sha256.Sum256([]byte("porta/" + g.ID))
	preferida := 20000 + int(binary.BigEndian.Uint16(h[:]))%20000
	for i := range 20 {
		if l, err := net.ListenTCP("tcp4", &net.TCPAddr{IP: net.IPv4(127, 0, 0, 1), Port: preferida + i}); err == nil {
			return l, preferida + i, nil
		}
	}
	return nil, 0, errors.New("nenhuma porta livre neste PC")
}
