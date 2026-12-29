package sala

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"io/fs"
	"mime"
	"net"
	"net/http"
	"net/url"
	"os"
	"path"
	"strings"
	"time"

	"concordo/amigos"
)

// Só estes tipos abrem dentro da página; o resto é sempre baixado, porque um
// arquivo malicioso aberto no nosso endereço poderia agir em nome da pessoa.
var abreNaPagina = map[string]bool{
	"image/png": true, "image/jpeg": true, "image/gif": true, "image/webp": true, "image/avif": true,
	"video/mp4": true, "video/webm": true, "audio/mpeg": true, "audio/wave": true, "application/ogg": true,
}

// Servidor devolve o site e a API. arquivos é a pasta web embutida no programa.
func (s *Sala) Servidor(arquivos fs.FS) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /ws", s.conversar)
	mux.HandleFunc("POST /enviar", s.enviar)
	mux.HandleFunc("GET /arquivo/{id}/{nome}", s.baixar)
	// A página pergunta isto antes de entrar, para saber se precisa do convite.
	mux.HandleFunc("GET /entrada", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Cache-Control", "no-store")
		s.mu.Lock()
		v := m{"livre": s.livre(), "sal": s.c.Sal}
		s.mu.Unlock()
		json.NewEncoder(w).Encode(v)
	})
	mux.HandleFunc("GET /saude", func(w http.ResponseWriter, _ *http.Request) { io.WriteString(w, amigos.Presente) })
	mux.HandleFunc("GET /", func(w http.ResponseWriter, r *http.Request) {
		nome := strings.TrimPrefix(path.Clean(r.URL.Path), "/")
		if nome == "" {
			nome = "index.html"
		}
		b, err := fs.ReadFile(arquivos, nome)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		h := sha256.Sum256(b)
		w.Header().Set("ETag", `"`+hex.EncodeToString(h[:8])+`"`)
		w.Header().Set("Cache-Control", "no-cache")
		w.Header().Set("Content-Type", tipoPeloNome(nome))
		http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(b))
	})
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !s.hostCerto(r.Host) {
			http.Error(w, "Endereço não permitido.", http.StatusForbidden)
			return
		}
		h := w.Header()
		h.Set("Content-Security-Policy", "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; font-src 'self'; manifest-src 'self'; "+
			"img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self' ws://"+hostSeguro(r.Host)+" wss://"+hostSeguro(r.Host)+
			"; base-uri 'none'; form-action 'none'; frame-ancestors 'none'")
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Permissions-Policy", "camera=(self), microphone=(self), display-capture=(self), geolocation=()")
		mux.ServeHTTP(w, r)
	})
}

// hostCerto barra o site que aponta o próprio nome para este PC, para conversar com a
// sala pelo navegador do dono. Endereço em números não serve para isso, então passa.
func (s *Sala) hostCerto(h string) bool {
	if n, _, err := net.SplitHostPort(h); err == nil {
		h = n
	}
	h = strings.ToLower(strings.Trim(h, "[]"))
	if h == "localhost" || net.ParseIP(h) != nil || strings.HasSuffix(h, ".trycloudflare.com") {
		return true
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	u, err := url.Parse(s.endereco)
	return err == nil && h != "" && h == strings.ToLower(u.Hostname())
}

func hostSeguro(h string) string {
	for _, r := range h {
		if !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || strings.ContainsRune(".-:[]", r)) {
			return "invalido"
		}
	}
	return h
}

// tipoPeloNome não usa o registro do Windows, que às vezes traz tipos errados.
func tipoPeloNome(n string) string {
	switch path.Ext(n) {
	case ".html":
		return "text/html; charset=utf-8"
	case ".js":
		return "text/javascript; charset=utf-8"
	case ".css":
		return "text/css; charset=utf-8"
	case ".woff2":
		return "font/woff2"
	case ".svg":
		return "image/svg+xml"
	case ".png":
		return "image/png"
	case ".wasm":
		return "application/wasm"
	case ".webmanifest":
		return "application/manifest+json"
	}
	return "text/plain; charset=utf-8"
}

func idValido(id string) bool {
	b, err := hex.DecodeString(id)
	return err == nil && len(b) == 16
}

func (s *Sala) enviar(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	p := s.porToken(r.Header.Get("X-Token"))
	reserva := r.ContentLength
	if reserva < 0 {
		reserva = maxArquivo // não disse o tamanho
	}
	cheio := s.disco+s.reservado+reserva > maxDisco
	pode := p != nil && !cheio && reserva <= maxArquivo
	if pode {
		s.reservado += reserva
		defer func() { s.mu.Lock(); s.reservado -= reserva; s.mu.Unlock() }()
	}
	s.mu.Unlock()
	switch {
	case p == nil:
		http.Error(w, "Entre na sala de novo.", http.StatusUnauthorized)
		return
	case r.ContentLength > maxArquivo:
		http.Error(w, "O arquivo passa de 50 MB.", http.StatusRequestEntityTooLarge)
		return
	case cheio:
		http.Error(w, "O espaço para arquivos da sala acabou.", http.StatusInsufficientStorage)
		return
	}
	id := hex.EncodeToString(sorteio(16))
	dir := s.caminho("arquivos", id)
	a, err := s.guardar(dir, id, p.ID, r.URL.Query().Get("nome"), http.MaxBytesReader(w, r.Body, maxArquivo))
	if err != nil {
		os.RemoveAll(dir)
		var grande *http.MaxBytesError
		if errors.As(err, &grande) {
			http.Error(w, "O arquivo passa de 50 MB.", http.StatusRequestEntityTooLarge)
			return
		}
		if disco := (*fs.PathError)(nil); errors.As(err, &disco) { // senão, foi a pessoa que desistiu ou caiu
			s.mu.Lock()
			s.falhou("guardar um arquivo", err)
			s.mu.Unlock()
		}
		http.Error(w, "Não deu para guardar o arquivo.", http.StatusInternalServerError)
		return
	}
	s.mu.Lock()
	s.disco += a.Tam
	s.mu.Unlock()
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(a)
}

func (s *Sala) guardar(dir, id, de, nome string, r io.Reader) (Anexo, error) {
	nome = limpar(strings.Map(func(r rune) rune {
		if strings.ContainsRune(`/\:*?"<>|`, r) {
			return '_'
		}
		return r
	}, nome), 120)
	if strings.Trim(nome, ". ") == "" {
		nome = "arquivo"
	}
	a := Anexo{ID: id, Nome: nome}
	if err := os.Mkdir(dir, 0o700); err != nil {
		return a, err
	}
	f, err := os.OpenFile(path.Join(dir, "conteudo"), os.O_CREATE|os.O_WRONLY|os.O_EXCL, 0o600)
	if err != nil {
		return a, err
	}
	inicio := make([]byte, 512)
	n, err := io.ReadFull(r, inicio)
	if err != nil && err != io.EOF && err != io.ErrUnexpectedEOF {
		f.Close()
		return a, err
	}
	// O tipo vem do conteúdo, não do que o navegador de quem enviou diz.
	a.Tipo = tipoPeloConteudo(inicio[:n])
	if a.Tam, err = io.Copy(f, io.MultiReader(bytes.NewReader(inicio[:n]), r)); err != nil {
		f.Close()
		return a, err
	}
	if err := f.Close(); err != nil {
		return a, err
	}
	return a, gravarDados(dir, guardado{Anexo: a, De: de})
}

// tipoPeloConteudo completa o do Go com o que a nuvem também reconhece: foto AVIF, vídeo
// de iPhone e MP3 sem etiqueta.
func tipoPeloConteudo(b []byte) string {
	tem := func(o int, t string) bool { return len(b) >= o+len(t) && string(b[o:o+len(t)]) == t }
	switch {
	case tem(4, "ftypavif"):
		return "image/avif"
	case tem(4, "ftyp"):
		return "video/mp4"
	case len(b) > 1 && b[0] == 0xff && b[1]&0xe6 == 0xe2:
		return "audio/mpeg"
	}
	t, _, _ := strings.Cut(http.DetectContentType(b), ";")
	return t
}

func gravarDados(dir string, g guardado) error {
	b, err := json.Marshal(g)
	if err != nil {
		return err
	}
	return os.WriteFile(path.Join(dir, "dados.json"), b, 0o600)
}

func (s *Sala) lerAnexo(id string) (a guardado, err error) {
	if !idValido(id) {
		return a, fs.ErrNotExist
	}
	b, err := os.ReadFile(s.caminho("arquivos", id, "dados.json"))
	if err != nil {
		return a, err
	}
	return a, json.Unmarshal(b, &a)
}

func (s *Sala) baixar(w http.ResponseWriter, r *http.Request) {
	a, err := s.lerAnexo(r.PathValue("id"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	f, err := os.Open(s.caminho("arquivos", a.ID, "conteudo"))
	if err != nil {
		http.NotFound(w, r)
		return
	}
	defer f.Close()
	tipo, modo := "application/octet-stream", "attachment"
	if abreNaPagina[a.Tipo] && !r.URL.Query().Has("baixar") {
		tipo, modo = a.Tipo, "inline"
	}
	h := w.Header()
	h.Set("Content-Type", tipo)
	h.Set("Content-Disposition", mime.FormatMediaType(modo, map[string]string{"filename": a.Nome}))
	h.Set("Content-Security-Policy", "default-src 'none'; sandbox")
	h.Set("Cache-Control", "private, max-age=31536000, immutable")
	http.ServeContent(w, r, "", time.Time{}, f)
}

// usar entrega um arquivo que a própria pessoa mandou e que ainda não foi usado. Assim
// ninguém apaga o de outro pondo-o numa mensagem sua.
func (s *Sala) usar(p *Pessoa, id string) (Anexo, bool) {
	g, err := s.lerAnexo(id)
	if err != nil || g.Usado || g.De != p.ID {
		return Anexo{}, false
	}
	g.Usado = true
	if err := gravarDados(s.caminho("arquivos", id), g); err != nil {
		s.falhou("guardar um arquivo", err)
		return Anexo{}, false
	}
	return g.Anexo, true
}

func (s *Sala) apagarArquivos(x Mensagem) {
	for _, a := range x.Anexos {
		if g, err := s.lerAnexo(a.ID); err == nil && os.RemoveAll(s.caminho("arquivos", a.ID)) == nil {
			s.disco -= g.Tam
		}
	}
}

// trocarFoto põe a foto da pessoa, já recortada pela página, e apaga a antiga.
func (s *Sala) trocarFoto(p *Pessoa, id string) bool {
	if id == p.Foto {
		return true
	}
	if id != "" {
		a, err := s.lerAnexo(id)
		if err != nil || a.Tam > maxFoto || !strings.HasPrefix(a.Tipo, "image/") || !abreNaPagina[a.Tipo] {
			return false
		}
		if _, ok := s.usar(p, id); !ok {
			return false
		}
	}
	s.apagarFoto(p)
	p.Foto = id
	return true
}

func (s *Sala) apagarFoto(p *Pessoa) {
	if a, err := s.lerAnexo(p.Foto); err == nil {
		s.apagarArquivos(Mensagem{Anexos: []Anexo{a.Anexo}})
	}
	p.Foto = ""
}
