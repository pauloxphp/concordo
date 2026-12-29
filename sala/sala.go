package sala

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"concordo/amigos"

	"github.com/coder/websocket"
)

// Sala guarda tudo; mu protege todos os campos.
type Sala struct {
	pasta string

	mu        sync.Mutex
	c         configuracao
	msgs      map[string][]Mensagem // por canal
	ultimo    int64                 // número da última mensagem
	disco     int64                 // bytes em arquivos
	conexoes  map[string]*conexao
	aoMudar   func()
	endereco  string                 // público, para o link de convite
	fixo      bool                   // o endereço é sempre o mesmo
	erros     map[string]*tentativas // senhas erradas, por pessoa e aparelho
	novas     balde                  // contas e convidados novos
	freios    map[string]*balde      // por pessoa, para o que grava ou avisa todo mundo
	reservado int64                  // de arquivos que estão chegando
	registro  []anotacao
}

// noCanal é quem está num canal de voz. Cada conexão (aba) conta separado.
type noCanal struct {
	SID    string `json:"sid"`
	Pessoa string `json:"pessoa"`
	Canal  string `json:"canal"`
	Mudo   bool   `json:"mudo"`
	Surdo  bool   `json:"surdo"`
	Camera bool   `json:"camera"`
	Tela   bool   `json:"tela"`
	Vez    string `json:"vez"`    // muda a cada entrada na voz; diz se a ligação direta ainda é a mesma
	SemSom bool   `json:"semSom"` // microfone aberto que não capta nada, como o mudo do fone
}

type conexao struct {
	calou      bool   // parou de dar sinal de vida, então não ganha tempo para voltar
	aparelho   string // resumo do número do aparelho
	sid        string
	p          *Pessoa
	tk         string    // resumo do token deste aparelho
	fora       time.Time // caiu agora há pouco e pode voltar
	guardados  [][]byte  // sinais que chegaram enquanto estava fora
	guardadosB int
	sai        chan []byte
	fechar     context.CancelFunc
	voz        *noCanal
	conta      balde // recados de voz
	fala       balde // mensagens
}

// balde limita a frequência: enche a cada segundo e gasta um por uso.
type balde struct {
	tem, max, porSeg float64
	em               time.Time
}

func (b *balde) usar() bool {
	n := time.Now()
	b.tem = min(b.max, b.tem+n.Sub(b.em).Seconds()*b.porSeg)
	b.em = n
	if b.tem < 1 {
		return false
	}
	b.tem--
	return true
}

func Abrir(pasta string) (*Sala, error) {
	s := &Sala{pasta: pasta, msgs: map[string][]Mensagem{}, conexoes: map[string]*conexao{}, erros: map[string]*tentativas{}, freios: map[string]*balde{}, novas: balde{tem: 40, max: 40, porSeg: 1. / 15, em: time.Now()}}
	return s, s.carregar()
}

// AoMudar avisa quem mostra a lista de pessoas. A função não pode demorar.
func (s *Sala) AoMudar(f func()) { s.mu.Lock(); s.aoMudar = f; s.mu.Unlock() }

func (s *Sala) Convite() string { s.mu.Lock(); defer s.mu.Unlock(); return s.c.Convite }
func (s *Sala) Chave() string   { s.mu.Lock(); defer s.mu.Unlock(); return s.c.Chave }
func (s *Sala) Grupo() string   { s.mu.Lock(); defer s.mu.Unlock(); return s.c.Grupo }

// PorEndereco guarda o endereço público, que quem está na sala usa para convidar.
func (s *Sala) PorEndereco(e string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.endereco = e
	s.todos(m{"t": "endereco", "endereco": e})
}

// EnderecoFixo diz que o endereço não é sorteado. Um endereço fixo pode ser
// adivinhado, então nele a entrada só é livre se o dono escolher.
func (s *Sala) EnderecoFixo() { s.mu.Lock(); s.fixo = true; s.mu.Unlock() }

// Amigos é o que o programa dos amigos leva dentro.
func (s *Sala) Amigos(quadro string) amigos.Grupo {
	s.mu.Lock()
	defer s.mu.Unlock()
	h := sha256.Sum256([]byte("grupo/" + s.c.Chave))
	return amigos.Grupo{ID: hex.EncodeToString(h[:8]), Nome: s.c.Grupo, Segredo: s.c.Segredo, Quadro: quadro}.DoDono(s.c.Assina)
}

// Recado diz a esse programa onde a sala está agora.
func (s *Sala) Recado() amigos.Recado {
	s.mu.Lock()
	defer s.mu.Unlock()
	return amigos.Recado{Endereco: s.endereco, Grupo: s.c.Grupo}
}

// Livre diz se basta abrir o endereço para entrar, sem convite.
func (s *Sala) Livre() bool { s.mu.Lock(); defer s.mu.Unlock(); return s.livre() }

func (s *Sala) livre() bool {
	if s.c.Livre != nil {
		return *s.c.Livre
	}
	return !s.fixo
}

func (s *Sala) MudarLivre(livre bool) { s.mu.Lock(); s.mudarLivre(livre); s.mu.Unlock() }

func (s *Sala) mudarLivre(livre bool) {
	s.c.Livre = &livre
	s.gravarEMudar()
}

// Presentes lista quem está com a sala aberta, em ordem alfabética.
func (s *Sala) Presentes() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	on := s.online()
	var ns []string
	for _, p := range s.c.Pessoas {
		if on[p.ID] {
			ns = append(ns, p.Nome)
		}
	}
	slices.Sort(ns)
	return ns
}

func (s *Sala) online() map[string]bool {
	on := map[string]bool{}
	for _, c := range s.conexoes {
		on[c.p.ID] = true
	}
	return on
}

func (s *Sala) pessoa(id string) *Pessoa {
	for _, p := range s.c.Pessoas {
		if p.ID == id {
			return p
		}
	}
	return nil
}

func (s *Sala) porToken(token string) *Pessoa {
	if token == "" {
		return nil
	}
	h := resumo(token)
	for _, p := range s.c.Pessoas {
		for _, x := range p.Senhas {
			if igual(x, h) {
				return p
			}
		}
	}
	return nil
}

func (s *Sala) canal(id string, voz bool) *Canal {
	for i := range s.c.Canais {
		if c := &s.c.Canais[i]; c.ID == id && c.Voz == voz {
			return c
		}
	}
	return nil
}

// ---- Envio ----

type m = map[string]any

func empacotar(v any) []byte { b, _ := json.Marshal(v); return b }

func (c *conexao) mandar(v any) { c.mandarBytes(empacotar(v)) }

func (c *conexao) mandarBytes(b []byte) {
	if !c.fora.IsZero() {
		return // quando voltar, recebe a situação inteira
	}
	select {
	case c.sai <- b:
	default:
		c.fechar() // lento demais; ele reconecta e recebe tudo de novo
	}
}

func (s *Sala) todos(v any) {
	b := empacotar(v)
	for _, c := range s.conexoes {
		c.mandarBytes(b)
	}
}

type pessoaPublica struct {
	ID     string `json:"id"`
	Nome   string `json:"nome"`
	Cor    int    `json:"cor"`
	Dono   bool   `json:"dono"`
	Online bool   `json:"online"`
	Conta  bool   `json:"conta"`
	Visita bool   `json:"visita"`
	Foto   string `json:"foto,omitempty"`
}

// situacao é o retrato que todos recebem quando algo muda na sala.
func (s *Sala) situacao() m {
	on := s.online()
	ps := []pessoaPublica{}
	for _, p := range s.c.Pessoas {
		ps = append(ps, pessoaPublica{p.ID, p.Nome, p.Cor, p.Dono, on[p.ID], p.Conta != "", p.Visita, p.Foto})
	}
	vs := []*noCanal{}
	for _, c := range s.conexoes {
		if c.voz != nil {
			vs = append(vs, c.voz)
		}
	}
	slices.SortFunc(vs, func(a, b *noCanal) int { return strings.Compare(a.SID, b.SID) })
	return m{"t": "sala", "livre": s.livre(), "barrados": len(s.c.Barrados), "grupo": s.c.Grupo, "canais": s.c.Canais, "pessoas": ps, "voz": vs}
}

func (s *Sala) mudou() {
	s.todos(s.situacao())
	if s.aoMudar != nil {
		s.aoMudar()
	}
}

// ---- Entrada ----

type recado struct {
	Foto       *string         `json:"foto"`
	SemSom     bool            `json:"semSom"`
	T          string          `json:"t"`
	Convite    string          `json:"convite"`
	Chave      string          `json:"chave"`
	Passe      string          `json:"passe"` // o segredo que vai no programa dos amigos
	Token      string          `json:"token"`
	Nome       string          `json:"nome"`
	Cor        int             `json:"cor"`
	SouEu      bool            `json:"souEu"`
	Modo       string          `json:"modo"`  // "criar" ou "conta", na tela de entrada
	Prova      string          `json:"prova"` // a senha, já embaralhada pela página
	ProvaAtual string          `json:"provaAtual"`
	SID        string          `json:"sid"` // o número que a conexão tinha antes de cair
	Vez        string          `json:"vez"`
	Volta      bool            `json:"volta"` // a página voltou de uma queda, a pessoa não clicou
	Aparelho   string          `json:"aparelho"`
	Canal      string          `json:"canal"`
	Texto      string          `json:"texto"`
	Anexos     []string        `json:"anexos"`
	ID         int64           `json:"id"`
	Antes      int64           `json:"antes"`
	Voz        bool            `json:"voz"`
	Livre      bool            `json:"livre"`
	Para       string          `json:"para"`
	Pessoa     string          `json:"pessoa"`
	D          json.RawMessage `json:"d"`
	Mudo       bool            `json:"mudo"`
	Surdo      bool            `json:"surdo"`
	Camera     bool            `json:"camera"`
	Tela       bool            `json:"tela"`
}

var errConvite = errors.New("convite")

// calado é quanto tempo a sala espera uma página que não dá sinal de vida.
const calado = 150 * time.Second

// porque resume o motivo de uma queda sem levar endereço de ninguém para o registro.
func porque(err error, st websocket.StatusCode) string {
	switch {
	case st >= 0:
		return fmt.Sprintf("código %d", st)
	case errors.Is(err, context.Canceled):
		return "parou de responder ou foi trocada por outra"
	case errors.Is(err, io.EOF), errors.Is(err, io.ErrUnexpectedEOF):
		return "a ligação acabou sem aviso"
	}
	return "a rede cortou"
}

// entrar confere o token ou o convite e devolve a pessoa e, se for o caso, um
// token novo para o navegador guardar.
func (s *Sala) entrar(r *recado) (*Pessoa, string, error) {
	var p *Pessoa
	if r.Modo == "" {
		p = s.porToken(r.Token)
	}
	dono := igual(s.c.Chave, r.Chave)
	aparelho := ""
	if len(r.Aparelho) >= 16 {
		aparelho = resumo(r.Aparelho)
	}
	if !dono && (p == nil || !p.Dono) && slices.Contains(s.c.Barrados, aparelho) {
		return nil, "", errors.New("removido")
	}
	if p != nil && (p.Dono || !dono) {
		s.lembrarAparelho(p, aparelho)
		return p, "", nil
	}
	if r.Modo == "conta" {
		p, err := s.comSenha(r, aparelho)
		if err != nil {
			return nil, "", err
		}
		return p, s.novoToken(p, aparelho), nil
	}
	if !dono && !s.livre() && !igual(s.c.Convite, r.Convite) && !igual(s.c.Segredo, r.Passe) {
		return nil, "", errConvite
	}
	if dono && p == nil { // a chave é de uma pessoa só: quem abriu a sala
		if i := slices.IndexFunc(s.c.Pessoas, func(x *Pessoa) bool { return x.Dono }); i >= 0 {
			p = s.c.Pessoas[i]
		}
	}
	if r.Modo == "criar" && !provaValida(r.Prova) {
		return nil, "", errors.New("fraca")
	}
	if p == nil {
		nome, visita := limpar(r.Nome, maxNome), false
		if nome == "" && (dono || r.Modo == "criar") {
			return nil, "", errors.New("nome")
		}
		if nome == "" {
			nome, visita = s.nomeDeVisita(), true
		}
		if len(s.c.Pessoas) >= maxPessoas {
			s.tirarVisitas()
		}
		if p = s.porNome(nome); p != nil {
			if p.Conta != "" {
				return nil, "", errors.New("temconta")
			}
			// Nome de antes das contas: quem tem o convite pode retomar, se a pessoa
			// não estiver na sala agora.
			if p.Dono || s.online()[p.ID] {
				return nil, "", errors.New("ocupado")
			}
			if !r.SouEu {
				return nil, "", errors.New("repetido")
			}
		} else if len(s.c.Pessoas) >= maxPessoas {
			return nil, "", errors.New("cheia")
		} else if !dono && !s.novas.usar() {
			return nil, "", errors.New("muitos")
		} else {
			p = &Pessoa{ID: novoID(), Nome: nome, Cor: cor(r.Cor), Visita: visita}
			s.c.Pessoas = append(s.c.Pessoas, p)
		}
	}
	if r.Modo == "criar" {
		p.Conta, p.Senhas, p.Visita = fazerConta(r.Prova), nil, false
	}
	p.Dono = p.Dono || dono
	return p, s.novoToken(p, aparelho), nil
}

// novoToken deixa este aparelho dentro da conta, sem pedir a senha de novo.
func (s *Sala) novoToken(p *Pessoa, aparelho string) string {
	token := novoCodigo() + novoCodigo()
	p.Senhas = append(p.Senhas, resumo(token))
	if n := len(p.Senhas); n > maxAparelhos {
		p.Senhas = p.Senhas[n-maxAparelhos:]
	}
	s.lembrarAparelho(p, aparelho)
	s.gravar()
	return token
}

func (s *Sala) lembrarAparelho(p *Pessoa, a string) {
	if a == "" || slices.Contains(p.Aparelhos, a) {
		return
	}
	p.Aparelhos = append(p.Aparelhos, a)
	if n := len(p.Aparelhos); n > maxAparelhos {
		p.Aparelhos = p.Aparelhos[n-maxAparelhos:]
	}
	s.gravar()
}

func (s *Sala) nomeDeVisita() string {
	for i := 1; ; i++ {
		if n := fmt.Sprint("Convidado ", i); s.porNome(n) == nil {
			return n
		}
	}
}

// tirarVisitas esquece quem entrou sem nome e já foi embora.
func (s *Sala) tirarVisitas() {
	on := s.online()
	s.c.Pessoas = slices.DeleteFunc(s.c.Pessoas, func(p *Pessoa) bool { return p.Visita && !on[p.ID] })
}

func (s *Sala) porNome(nome string) *Pessoa {
	k := chaveDoNome(nome)
	for _, p := range s.c.Pessoas {
		if chaveDoNome(p.Nome) == k {
			return p
		}
	}
	return nil
}

func cor(n int) int { return max(0, n) % 8 }

func (s *Sala) conversar(w http.ResponseWriter, r *http.Request) {
	ws, err := websocket.Accept(w, r, nil) // recusa páginas de outros endereços
	if err != nil {
		return
	}
	defer ws.CloseNow()
	ws.SetReadLimit(256 << 10)
	ctx, fechar := context.WithCancel(context.Background())
	defer fechar()

	var e recado
	prazo, fim := context.WithTimeout(ctx, 20*time.Second)
	_, b, err := ws.Read(prazo)
	fim()
	if err != nil || json.Unmarshal(b, &e) != nil || e.T != "entrar" {
		return
	}
	c := &conexao{sai: make(chan []byte, 512), fechar: fechar,
		conta: balde{tem: 600, max: 600, porSeg: 100, em: time.Now()}, fala: balde{tem: 8, max: 8, porSeg: 1.5, em: time.Now()}}

	s.mu.Lock()
	p, token, err := s.entrar(&e)
	if err != nil {
		s.mu.Unlock()
		if errors.Is(err, errConvite) || errors.Is(err, errSenha) {
			time.Sleep(time.Second)
		}
		ws.Write(ctx, websocket.MessageText, empacotar(m{"t": "recusado", "motivo": err.Error()}))
		ws.Close(websocket.StatusNormalClosure, "")
		return
	}
	c.p, c.tk, c.aparelho = p, resumo(e.Token), resumo(e.Aparelho)
	if token != "" {
		c.tk = resumo(token)
	}
	guardados := s.retomar(c, e.SID)
	s.conexoes[c.sid] = c
	if c.voz == nil {
		s.registrar("%s entrou", p.Nome)
	}
	ola := m{"t": "ola", "ping": true, "naVoz": c.voz != nil, "sid": c.sid, "eu": p.ID, "ice": s.c.ICE, "maxArquivo": maxArquivo, "endereco": s.endereco, "convite": s.c.Convite}
	if token != "" {
		ola["token"] = token
	}
	ultimas := m{}
	for id, ms := range s.msgs {
		if len(ms) > 0 {
			ultimas[id] = ms[len(ms)-1].ID
		}
	}
	ola["ultimas"] = ultimas
	c.mandar(ola)
	s.mudou()
	for _, b := range guardados {
		c.mandarBytes(b)
	}
	s.mu.Unlock()

	fimDe := errors.New("a sala fechou")
	defer func() {
		st := websocket.CloseStatus(fimDe)
		s.mu.Lock()
		s.caiu(c, st == websocket.StatusGoingAway || st == websocket.StatusNormalClosure, porque(fimDe, st))
		s.mu.Unlock()
	}()

	go func() {
		defer fechar()
		for {
			select {
			case b := <-c.sai:
				prazo, fim := context.WithTimeout(ctx, 30*time.Second)
				err := ws.Write(prazo, websocket.MessageText, b)
				fim()
				if err != nil {
					return
				}
			case <-ctx.Done():
				return
			}
		}
	}()

	// A página dá sinal de vida a cada 15 segundos. Com a internet entupida pela
	// tela, ou com o relógio que o Windows desacelera numa janela escondida, ele
	// atrasa; por isso a paciência é grande. Ficar em silêncio na voz não conta.
	silencio := time.AfterFunc(calado, func() { s.mu.Lock(); c.calou = true; s.mu.Unlock(); fechar() })
	defer silencio.Stop()
	for {
		_, b, err := ws.Read(ctx)
		if err != nil {
			fimDe = err
			return
		}
		silencio.Reset(calado)
		if string(b) == "ping" {
			s.mu.Lock()
			c.mandarBytes([]byte("pong"))
			s.mu.Unlock()
			continue
		}
		var r recado
		if json.Unmarshal(b, &r) != nil {
			return
		}
		s.mu.Lock()
		s.tratar(c, &r)
		s.mu.Unlock()
	}
}

// ---- Pedidos ----

// freio limita, por pessoa e não por conexão, o que grava ou avisa todo mundo.
func (s *Sala) freio(p *Pessoa, qual string, max, porSeg float64) bool {
	b := s.freios[p.ID+qual]
	if b == nil {
		if len(s.freios) > 2000 {
			clear(s.freios)
		}
		b = &balde{tem: max, max: max, porSeg: porSeg, em: time.Now()}
		s.freios[p.ID+qual] = b
	}
	return b.usar()
}

func (s *Sala) tratar(c *conexao, r *recado) {
	if !c.conta.usar() || s.pessoa(c.p.ID) != c.p { // foi removida agora há pouco
		return
	}
	switch r.T {
	case "perfil", "canal.criar", "conta.senha":
		if !s.freio(c.p, "grava", 8, 1./3) {
			c.mandar(m{"t": "aviso", "texto": "Calma: mudanças demais em pouco tempo."})
			return
		}
	case "voz", "estado":
		if !s.freio(c.p, "voz", 40, 10) {
			return
		}
	case "historico":
		if !s.freio(c.p, "historico", 40, 5) {
			return
		}
	case "digitando":
		if !s.freio(c.p, "digitando", 10, 1) {
			return
		}
	}
	switch r.T {
	case "sinal":
		// Só repassa entre quem está no mesmo canal de voz.
		if o := s.conexoes[r.Para]; o != nil && c.voz != nil && o.voz != nil && o.voz.Canal == c.voz.Canal {
			b := empacotar(m{"t": "sinal", "de": c.sid, "vez": c.voz.Vez, "d": r.D})
			if o.fora.IsZero() {
				o.mandarBytes(b)
			} else if len(o.guardados) < maxGuardados && o.guardadosB+len(b) < maxGuardadoB {
				o.guardados, o.guardadosB = append(o.guardados, b), o.guardadosB+len(b)
			}
		}
	case "voz":
		s.mudarVoz(c, r)
	case "estado":
		if v := c.voz; v != nil {
			v.Mudo, v.Surdo, v.Camera, v.Tela, v.SemSom = r.Mudo, r.Surdo, r.Camera, r.Tela, r.SemSom
			s.mudou()
		}
	case "digitando":
		if s.canal(r.Canal, false) != nil {
			s.todos(m{"t": "digitando", "canal": r.Canal, "pessoa": c.p.ID})
		}
	case "historico":
		s.historico(c, r)
	case "mensagem":
		s.mensagem(c, r)
	case "apagar":
		s.apagar(c, r)
	case "perfil":
		nome := limpar(r.Nome, maxNome)
		if o := s.porNome(nome); nome == "" || o != nil && o != c.p {
			c.mandar(m{"t": "aviso", "texto": "Esse nome já está em uso."})
			return
		}
		if r.Foto != nil && !s.trocarFoto(c.p, *r.Foto) {
			c.mandar(m{"t": "aviso", "texto": "Essa imagem não serve de foto."})
		}
		c.p.Visita = c.p.Visita && nome == c.p.Nome
		c.p.Nome, c.p.Cor = nome, cor(r.Cor)
		s.gravarEMudar()
	case "conta.senha":
		s.trocarSenha(c, r)
	case "conta.sair":
		s.sairDaConta(c)
	case "canal.criar":
		nome := limpar(r.Nome, maxNome)
		if nome == "" || len(s.c.Canais) >= maxCanais {
			return
		}
		s.c.Canais = append(s.c.Canais, Canal{novoID(), nome, r.Voz})
		s.gravarEMudar()
	default:
		if c.p.Dono {
			s.tratarDono(c, r)
		}
	}
}

func (s *Sala) tratarDono(c *conexao, r *recado) {
	nome := limpar(r.Nome, maxNome)
	i := slices.IndexFunc(s.c.Canais, func(x Canal) bool { return x.ID == r.Canal })
	switch r.T {
	case "grupo.renomear":
		if nome != "" {
			s.c.Grupo = nome
			s.gravarEMudar()
		}
	case "canal.renomear":
		if nome != "" && i >= 0 {
			s.c.Canais[i].Nome = nome
			s.gravarEMudar()
		}
	case "canal.apagar":
		if i < 0 {
			return
		}
		textos := 0
		for _, x := range s.c.Canais {
			if !x.Voz {
				textos++
			}
		}
		if !s.c.Canais[i].Voz && textos == 1 {
			c.mandar(m{"t": "aviso", "texto": "Precisa sobrar pelo menos um canal de conversa."})
			return
		}
		for _, o := range s.conexoes {
			if o.voz != nil && o.voz.Canal == r.Canal {
				o.voz = nil
			}
		}
		for _, x := range s.msgs[r.Canal] {
			s.apagarArquivos(x)
		}
		delete(s.msgs, r.Canal)
		if err := os.RemoveAll(s.caminho("mensagens", s.c.Canais[i].ID+".jsonl")); err != nil {
			s.falhou("apagar as mensagens de um canal", err)
		}
		s.c.Canais = slices.Delete(s.c.Canais, i, i+1)
		s.gravarEMudar()
	case "pessoa.remover":
		if p := s.pessoa(r.Pessoa); p != nil && !p.Dono {
			s.c.Pessoas = slices.DeleteFunc(s.c.Pessoas, func(x *Pessoa) bool { return x == p })
			for sid, o := range s.conexoes {
				if o.p == p && !o.fora.IsZero() {
					delete(s.conexoes, sid)
				} else if o.p == p {
					o.mandar(m{"t": "removido"})
					time.AfterFunc(time.Second, o.fechar)
				}
			}
			// Com o link antigo ou a entrada livre, a pessoa voltaria pelo navegador;
			// pelo programa, quem segura é a lista de aparelhos barrados.
			s.apagarFoto(p)
			s.c.Barrados = append(s.c.Barrados, p.Aparelhos...)
			s.novoConvite()
			s.mudarLivre(false)
		}
	case "conta.nova":
		s.senhaProvisoria(c, r)
	case "registro":
		c.mandar(m{"t": "registro", "linhas": s.registro})
	case "entrada":
		s.mudarLivre(r.Livre)
	case "perdoar":
		s.c.Barrados = nil
		s.gravarEMudar()
	case "convite.novo":
		// Troca também o segredo do programa: os antigos deixam de achar a sala.
		s.c.Segredo = amigos.NovoSegredo()
		s.novoConvite()
		s.gravarEMudar()
	}
}

func (s *Sala) novoConvite() {
	s.c.Convite = novoCodigo()
	for _, o := range s.conexoes {
		if s.pessoa(o.p.ID) != nil { // menos quem acabou de ser removido
			o.mandar(m{"t": "convite", "convite": s.c.Convite})
		}
	}
}

func (s *Sala) gravarEMudar() {
	s.gravar()
	s.mudou()
}

func (s *Sala) mudarVoz(c *conexao, r *recado) {
	canal := r.Canal
	if canal == "" {
		if c.voz != nil {
			c.voz = nil
			s.mudou()
		}
		return
	}
	if s.canal(canal, true) == nil {
		return
	}
	// A mesma pessoa em dois lugares daria eco: o último a entrar fica. Voltar de uma
	// queda não é entrar: se a voz passou para outro aparelho, ela continua lá.
	if r.Volta {
		for _, o := range s.conexoes {
			if o != c && o.p == c.p && o.voz != nil && o.fora.IsZero() {
				c.mandar(m{"t": "voz.assumida"})
				return
			}
		}
	}
	for _, o := range s.conexoes {
		if o != c && o.p == c.p && o.voz != nil {
			o.voz = nil
			o.mandar(m{"t": "voz.assumida"})
		}
	}
	if len(r.Vez) > maxVez {
		r.Vez = r.Vez[:maxVez]
	}
	c.voz = &noCanal{c.sid, c.p.ID, canal, r.Mudo, r.Surdo, r.Camera, r.Tela, r.Vez, r.SemSom}
	s.mudou()
}

func (s *Sala) historico(c *conexao, r *recado) {
	if s.canal(r.Canal, false) == nil {
		return
	}
	ms := s.msgs[r.Canal]
	if r.Antes > 0 {
		i, _ := slices.BinarySearchFunc(ms, r.Antes, func(x Mensagem, id int64) int { return int(x.ID - id) })
		ms = ms[:i]
	}
	mais := len(ms) > porPagina
	if mais {
		ms = ms[len(ms)-porPagina:]
	}
	if ms == nil {
		ms = []Mensagem{}
	}
	c.mandar(m{"t": "historico", "canal": r.Canal, "antes": r.Antes, "mensagens": ms, "mais": mais})
}

func (s *Sala) mensagem(c *conexao, r *recado) {
	texto := strings.TrimSpace(strings.ToValidUTF8(r.Texto, ""))
	if s.canal(r.Canal, false) == nil || len(r.Anexos) > maxAnexos || utf8.RuneCountInString(texto) > maxTexto {
		return
	}
	if !c.fala.usar() {
		c.mandar(m{"t": "aviso", "texto": "Calma: mensagens demais em pouco tempo."})
		return
	}
	x := Mensagem{De: c.p.ID, Nome: c.p.Nome, Cor: c.p.Cor, Texto: texto, Em: agora()}
	for _, id := range r.Anexos {
		if a, ok := s.usar(c.p, id); ok {
			x.Anexos = append(x.Anexos, a)
		}
	}
	if x.Texto == "" && len(x.Anexos) == 0 {
		return
	}
	s.ultimo++
	x.ID = s.ultimo
	if err := s.anotar(r.Canal, x); err != nil {
		s.falhou("gravar uma mensagem", err)
		c.mandar(m{"t": "aviso", "texto": "A mensagem não foi gravada no PC do dono da sala."})
		return
	}
	ms := append(s.msgs[r.Canal], x)
	if len(ms) > maxNaMemoria+500 {
		ms = slices.Clone(ms[500:])
	}
	s.msgs[r.Canal] = ms
	s.todos(m{"t": "mensagem", "canal": r.Canal, "mensagem": x})
}

func (s *Sala) apagar(c *conexao, r *recado) {
	ms := s.msgs[r.Canal]
	i, achou := slices.BinarySearchFunc(ms, r.ID, func(x Mensagem, id int64) int { return int(x.ID - id) })
	if !achou || ms[i].De != c.p.ID && !c.p.Dono {
		return
	}
	if err := s.anotar(r.Canal, Mensagem{ID: r.ID, Apagada: true}); err != nil {
		s.falhou("apagar uma mensagem", err)
		return
	}
	s.apagarArquivos(ms[i])
	s.msgs[r.Canal] = slices.Delete(ms, i, i+1)
	s.todos(m{"t": "apagada", "canal": r.Canal, "id": r.ID})
}
