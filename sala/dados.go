// Pacote sala é o servidor do Concordo: quem entrou, os canais, as mensagens, os
// arquivos e o recado entre os navegadores para a voz e a tela irem direto de um
// PC para o outro.
//
// Criado por Paulo (pauloxphp). Copyright (c) 2026.
package sala

import (
	"bufio"
	"bytes"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base32"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"concordo/amigos"

	"golang.org/x/text/unicode/norm"
)

const (
	maxTexto      = 4000
	maxNome       = 24
	maxCanais     = 50
	maxPessoas    = 200
	maxAparelhos  = 10 // por pessoa
	maxFoto       = 400 << 10
	maxVez        = 32
	maxGuardadoB  = 1 << 20 // bytes de sinais para quem caiu
	maxAnexos     = 10
	maxArquivo    = 50 << 20
	maxDisco      = 5 << 30
	maxNaMemoria  = 5000 // mensagens por canal
	porPagina     = 60
	caracteresCod = 16
)

type Canal struct {
	ID   string `json:"id"`
	Nome string `json:"nome"`
	Voz  bool   `json:"voz"`
}

type Pessoa struct {
	ID   string `json:"id"`
	Nome string `json:"nome"`
	Cor  int    `json:"cor"`
	Dono bool   `json:"dono"`
	Foto string `json:"foto,omitempty"` // número do arquivo
	// Entrou sem dizer o nome: some da lista quando a sala é reaberta.
	Visita bool   `json:"visita,omitempty"`
	Conta  string `json:"conta,omitempty"` // resumo da senha; vazia = sem conta
	// SHA-256 dos tokens guardados nos navegadores da pessoa, o mais novo no fim.
	Senhas []string `json:"senhas,omitempty"`
	// Resumo dos aparelhos por onde a pessoa entrou, para poder barrar.
	Aparelhos []string `json:"aparelhos,omitempty"`
}

type Anexo struct {
	ID   string `json:"id"`
	Nome string `json:"nome"`
	Tipo string `json:"tipo"`
	Tam  int64  `json:"tam"`
}

// guardado é o que fica no disco junto do arquivo. Só quem mandou pode usar, uma vez.
type guardado struct {
	Anexo
	De    string `json:"de,omitempty"`
	Usado bool   `json:"usado,omitempty"`
}

type Mensagem struct {
	ID      int64   `json:"id"`
	De      string  `json:"de"`
	Nome    string  `json:"nome"`
	Cor     int     `json:"cor"`
	Texto   string  `json:"texto,omitempty"`
	Anexos  []Anexo `json:"anexos,omitempty"`
	Em      int64   `json:"em"`
	Apagada bool    `json:"apagada,omitempty"`
}

type ServidorICE struct {
	URLs       []string `json:"urls"`
	Usuario    string   `json:"username,omitempty"`
	Credencial string   `json:"credential,omitempty"`
}

// configuracao é o conteúdo de sala.json.
type configuracao struct {
	Grupo    string        `json:"grupo"`
	Marca    string        `json:"marca"` // "concordo" depois da troca de nome do programa
	Convite  string        `json:"convite"`
	Livre    *bool         `json:"entrada_livre,omitempty"` // sem escolha, depende do endereço
	Chave    string        `json:"chave_do_dono"`
	Segredo  string        `json:"segredo_do_programa"` // vai dentro do programa dos amigos
	Sal      string        `json:"sal_das_senhas"`      // vai para a página, que embaralha as senhas com ele
	Assina   string        `json:"chave_do_recado"`     // assina o endereço da sala para o programa dos amigos
	Barrados []string      `json:"barrados,omitempty"`  // aparelhos de quem foi removido
	Canais   []Canal       `json:"canais"`
	Pessoas  []*Pessoa     `json:"pessoas"`
	ICE      []ServidorICE `json:"servidores_ice"`
}

func sorteio(n int) []byte {
	b := make([]byte, n)
	rand.Read(b)
	return b
}

func novoID() string { return hex.EncodeToString(sorteio(8)) }

func novoCodigo() string {
	return strings.ToLower(base32.StdEncoding.EncodeToString(sorteio(10)))[:caracteresCod]
}

func resumo(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}

func igual(a, b string) bool {
	return a != "" && subtle.ConstantTimeCompare([]byte(a), []byte(b)) == 1
}

// limpar tira caracteres invisíveis e corta no tamanho.
func limpar(s string, max int) string {
	s = norm.NFC.String(s)
	s = strings.Map(func(r rune) rune {
		switch {
		case r == utf8.RuneError || unicode.IsControl(r):
			return ' '
		case unicode.Is(unicode.Cf, r) && r != 0x200D:
			return -1
		}
		return r
	}, s)
	s = strings.Join(strings.Fields(s), " ")
	if r := []rune(s); len(r) > max {
		s = strings.TrimSpace(string(r[:max]))
	}
	if chaveDoNome(s) == "" {
		return ""
	}
	return s
}

// chaveDoNome junta os nomes que parecem iguais na tela: maiúsculas, acento separado da
// letra, letra de largura diferente e caracteres que não aparecem.
func chaveDoNome(nome string) string {
	return strings.Join(strings.Fields(strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Cf, r) || unicode.Is(unicode.Other_Default_Ignorable_Code_Point, r) || unicode.Is(unicode.Variation_Selector, r) {
			return -1
		}
		return unicode.ToLower(r)
	}, norm.NFKC.String(nome))), " ")
}

func (s *Sala) caminho(p ...string) string { return filepath.Join(append([]string{s.pasta}, p...)...) }

func (s *Sala) carregar() error {
	for _, p := range []string{"mensagens", "arquivos"} {
		if err := os.MkdirAll(s.caminho(p), 0o700); err != nil {
			return err
		}
	}
	b, err := os.ReadFile(s.caminho("sala.json"))
	switch {
	case errors.Is(err, fs.ErrNotExist):
		s.c = configuracao{Grupo: "Concordo", Marca: "concordo", Convite: novoCodigo(), Chave: novoCodigo() + novoCodigo(),
			Canais: []Canal{{novoID(), "geral", false}, {novoID(), "prints e links", false}, {novoID(), "Sala", true}, {novoID(), "Jogando", true}},
			ICE:    []ServidorICE{{URLs: []string{"stun:stun.cloudflare.com:3478", "stun:stun.l.google.com:19302"}}}}
		s.c.Segredo, s.c.Sal, s.c.Assina = amigos.NovoSegredo(), novoID()+novoID(), amigos.NovoSegredo()
		return s.salvar()
	case err != nil:
		return err
	}
	if err := json.Unmarshal(b, &s.c); err != nil {
		return fmt.Errorf("sala.json está danificado: %w", err)
	}
	s.tirarVisitas()
	// O que faltar veio de uma versão anterior.
	antes := s.c
	if s.c.Marca == "" { // o programa ainda se chamava Resenha
		if s.c.Grupo == "Resenha" {
			s.c.Grupo = "Concordo"
		}
		s.c.Marca = "concordo"
	}
	if s.c.Sal == "" {
		s.c.Sal = novoID() + novoID()
	}
	if s.c.Segredo == "" {
		s.c.Segredo = amigos.NovoSegredo()
	}
	if s.c.Assina == "" {
		s.c.Assina = amigos.NovoSegredo()
	}
	if s.c.Marca != antes.Marca || s.c.Sal != antes.Sal || s.c.Segredo != antes.Segredo || s.c.Assina != antes.Assina {
		if err := s.salvar(); err != nil {
			return err
		}
	}
	for _, c := range s.c.Canais {
		if !c.Voz {
			if s.msgs[c.ID], err = lerMensagens(s.caminho("mensagens", c.ID+".jsonl")); err != nil {
				return err
			}
			if n := len(s.msgs[c.ID]); n > 0 {
				s.ultimo = max(s.ultimo, s.msgs[c.ID][n-1].ID)
			}
		}
	}
	s.varrerArquivos()
	return filepath.WalkDir(s.caminho("arquivos"), func(_ string, d fs.DirEntry, err error) error {
		if err == nil && !d.IsDir() {
			if i, err := d.Info(); err == nil {
				s.disco += i.Size()
			}
		}
		return err
	})
}

var padraoID = regexp.MustCompile(`"[0-9a-f]{32}"`)

// varrerArquivos apaga envios que nunca viraram mensagem (a pessoa desistiu).
func (s *Sala) varrerArquivos() {
	usados := map[string]bool{}
	for _, p := range s.c.Pessoas {
		usados[p.Foto] = true
	}
	for _, c := range s.c.Canais {
		b, err := os.ReadFile(s.caminho("mensagens", c.ID+".jsonl"))
		if err != nil && !errors.Is(err, fs.ErrNotExist) {
			return // na dúvida, não apaga nada
		}
		for _, id := range padraoID.FindAll(b, -1) {
			usados[string(id[1:33])] = true
		}
	}
	ds, _ := os.ReadDir(s.caminho("arquivos"))
	for _, d := range ds {
		i, err := d.Info()
		if err == nil && idValido(d.Name()) && !usados[d.Name()] && time.Since(i.ModTime()) > 24*time.Hour {
			os.RemoveAll(s.caminho("arquivos", d.Name()))
		}
	}
}

func (s *Sala) salvar() error {
	b, err := json.MarshalIndent(s.c, "", "  ")
	if err != nil {
		return err
	}
	return trocarArquivo(s.caminho("sala.json"), b)
}

// gravar é o salvar do dia a dia: a sala segue no ar, e o dono acha o erro no registro.
func (s *Sala) gravar() {
	if err := s.salvar(); err != nil {
		s.falhou("gravar a sala", err)
	}
}

// trocarArquivo grava em outro arquivo e só troca depois que ele está mesmo no disco. Sem
// isso, uma queda de luz pode deixar o arquivo vazio.
func trocarArquivo(arq string, b []byte) error {
	f, err := os.OpenFile(arq+".novo", os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
	if err != nil {
		return err
	}
	_, err = f.Write(b)
	if err = errors.Join(err, f.Sync(), f.Close()); err != nil {
		return err
	}
	return os.Rename(arq+".novo", arq)
}

// regravar põe num arquivo só as mensagens que sobraram.
func regravar(arq string, ms []Mensagem) error {
	var b bytes.Buffer
	for _, m := range ms {
		l, err := json.Marshal(m)
		if err != nil {
			return err
		}
		b.Write(l)
		b.WriteByte('\n')
	}
	return trocarArquivo(arq, b.Bytes())
}

// lerMensagens lê uma mensagem por linha. Apagar só acrescenta uma linha nova
// com o mesmo número, que vale no lugar da antiga.
func lerMensagens(arq string) ([]Mensagem, error) {
	f, err := os.Open(arq)
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var ms []Mensagem
	apagou := false
	r := bufio.NewReader(f)
	for {
		l, err := r.ReadBytes('\n')
		var m Mensagem
		// Linha pela metade (queda de luz) é ignorada.
		if json.Unmarshal(l, &m) == nil && m.ID > 0 {
			i, achou := slices.BinarySearchFunc(ms, m.ID, func(x Mensagem, id int64) int { return int(x.ID - id) })
			switch {
			case m.Apagada && achou:
				ms, apagou = slices.Delete(ms, i, i+1), true
			case m.Apagada:
				apagou = true
			case !achou:
				ms = slices.Insert(ms, i, m)
			}
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
	}
	if apagou { // o que foi apagado sai também do disco
		if err := regravar(arq, ms); err != nil {
			log.Print("tirando do disco o que foi apagado: ", err) // fica para a próxima vez
		}
	}
	if n := len(ms); n > maxNaMemoria {
		ms = slices.Clone(ms[n-maxNaMemoria:])
	}
	return ms, nil
}

func (s *Sala) anotar(canal string, m Mensagem) error {
	b, err := json.Marshal(m)
	if err != nil {
		return err
	}
	f, err := os.OpenFile(s.caminho("mensagens", canal+".jsonl"), os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err != nil {
		return err
	}
	// A quebra na frente separa de uma linha que tenha ficado pela metade.
	_, err = f.Write(slices.Concat([]byte("\n"), b, []byte("\n")))
	return errors.Join(err, f.Close())
}

func agora() int64 { return time.Now().UnixMilli() }
