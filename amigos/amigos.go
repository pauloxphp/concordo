// Pacote amigos faz o programa de quem entra achar a sala sozinho, mesmo com o
// endereço mudando a cada vez.
//
// Quem abre a sala deixa o endereço do momento num quadro de recados público
// (ntfy.sh), criptografado com um segredo do grupo. O programa dos amigos leva
// esse segredo dentro dele. O quadro não sabe de quem é nem o que diz.
//
// Criado por Paulo (pauloxphp). Copyright (c) 2026.
package amigos

import (
	"bufio"
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/ed25519"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

const QuadroPadrao = "https://ntfy.sh"

// Presente é a resposta da sala quando alguém pergunta se ela está aí. Esta palavra,
// a do quadro e a marca no fim do programa vêm do primeiro nome do Concordo e não
// podem mudar: os programas que os amigos já têm procuram por elas.
const Presente = "resenha"

// Servidores costumam barrar programas que não se identificam.
const agente = "Concordo/2 (sala de amigos)"

// Grupo é o que o programa dos amigos precisa saber.
type Grupo struct {
	ID      string `json:"id"` // não muda quando a chave do grupo é trocada
	Nome    string `json:"grupo"`
	Segredo string `json:"segredo"` // 32 bytes em hexadecimal
	Quadro  string `json:"quadro,omitempty"`
	// Endereco fixo da sala, quando ela está na nuvem. Aí não precisa de recado.
	Endereco string `json:"endereco,omitempty"`
	// Publica confere a assinatura do dono nos recados. Todo programa de amigo tem o
	// segredo que os abre, então sem ela qualquer um poderia mandar os outros para uma
	// sala falsa. Vazia nos programas criados antes disto.
	Publica string `json:"publica,omitempty"`
	privada string // só no programa do dono
}

// DoDono devolve o grupo capaz de publicar recados. semente são 32 bytes em hexadecimal.
func (g Grupo) DoDono(semente string) Grupo {
	if b, err := hex.DecodeString(semente); err == nil && len(b) == ed25519.SeedSize {
		k := ed25519.NewKeyFromSeed(b)
		g.Publica, g.privada = hex.EncodeToString(k.Public().(ed25519.PublicKey)), string(k)
	}
	return g
}

// Recado diz onde a sala está agora.
type Recado struct {
	Endereco string `json:"e"` // vazio = fechada
	Grupo    string `json:"g"`
	Em       int64  `json:"t"`
	Assinado []byte `json:"s,omitempty"`
}

// adiantado é o quanto o relógio do dono pode estar à frente do relógio do amigo. É largo
// porque muito PC está com a hora ou o fuso errado; quem barra recado falso é a assinatura.
const adiantado = 26 * time.Hour

func (r Recado) assinavel() []byte {
	return fmt.Appendf(nil, "concordo/recado\n%d\n%s", r.Em, r.Endereco)
}

func (g Grupo) vale(r Recado) bool {
	if g.Publica == "" {
		return true
	}
	k, err := hex.DecodeString(g.Publica)
	return err == nil && len(k) == ed25519.PublicKeySize && ed25519.Verify(k, r.assinavel(), r.Assinado) && time.UnixMilli(r.Em).Before(time.Now().Add(adiantado))
}

var ErrSemRecado = errors.New("nenhum recado da sala")

func (g Grupo) derivar(uso string) []byte {
	h := sha256.Sum256([]byte("resenha/1/" + uso + "/" + g.Segredo))
	return h[:]
}

func (g Grupo) endereco() string {
	q := strings.TrimRight(g.Quadro, "/")
	if q == "" {
		q = QuadroPadrao
	}
	return q + "/resenha-" + hex.EncodeToString(g.derivar("quadro")[:16])
}

func (g Grupo) cifra() (cipher.AEAD, error) {
	b, err := aes.NewCipher(g.derivar("chave"))
	if err != nil {
		return nil, err
	}
	return cipher.NewGCM(b)
}

var cliente = &http.Client{Timeout: 12 * time.Second}

// Publicar troca o recado do grupo.
func (g Grupo) Publicar(ctx context.Context, r Recado) error {
	c, err := g.cifra()
	if err != nil {
		return err
	}
	if g.privada != "" {
		r.Assinado = ed25519.Sign(ed25519.PrivateKey(g.privada), r.assinavel())
	}
	b, err := json.Marshal(r)
	if err != nil {
		return err
	}
	n := make([]byte, c.NonceSize())
	rand.Read(n)
	corpo := base64.RawStdEncoding.EncodeToString(c.Seal(n, n, b, nil))
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, g.endereco(), strings.NewReader(corpo))
	if err != nil {
		return err
	}
	req.Header.Set("User-Agent", agente)
	resp, err := cliente.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	io.Copy(io.Discard, io.LimitReader(resp.Body, 64<<10))
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("o quadro de recados respondeu %s", resp.Status)
	}
	return nil
}

// Procurar lê o recado mais novo. Ignora qualquer coisa que não abra com o
// segredo do grupo, porque o quadro é público.
func (g Grupo) Procurar(ctx context.Context) (Recado, error) {
	var melhor Recado
	c, err := g.cifra()
	if err != nil {
		return melhor, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, g.endereco()+"/json?poll=1&since=all", nil)
	if err != nil {
		return melhor, err
	}
	req.Header.Set("User-Agent", agente)
	resp, err := cliente.Do(req)
	if err != nil {
		return melhor, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return melhor, fmt.Errorf("o quadro de recados respondeu %s", resp.Status)
	}
	l := bufio.NewScanner(io.LimitReader(resp.Body, 4<<20))
	l.Buffer(nil, 64<<10)
	for l.Scan() {
		var m struct{ Event, Message string }
		if json.Unmarshal(l.Bytes(), &m) != nil || m.Event != "message" {
			continue
		}
		b, err := base64.RawStdEncoding.DecodeString(m.Message)
		if err != nil || len(b) < c.NonceSize() {
			continue
		}
		aberto, err := c.Open(nil, b[:c.NonceSize()], b[c.NonceSize():], nil)
		var r Recado
		if err != nil || json.Unmarshal(aberto, &r) != nil || r.Em <= melhor.Em || !g.vale(r) {
			continue
		}
		if u, err := url.Parse(r.Endereco); r.Endereco != "" && (err != nil || u.Scheme != "https" && u.Hostname() != "127.0.0.1" && u.Hostname() != "localhost") {
			continue
		}
		melhor = r
	}
	if err := l.Err(); err != nil {
		return melhor, err
	}
	if melhor.Em == 0 {
		return melhor, ErrSemRecado
	}
	return melhor, nil
}

func NovoSegredo() string {
	b := make([]byte, 32)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// ---- Grupo dentro do programa ----

// O programa dos amigos é o mesmo da sala, com o grupo escrito no fim do arquivo:
// dados, tamanho (4 bytes) e esta marca.
var marca = []byte("RESENHA-AMIGOS-1")

// Juntar devolve o programa com o grupo dentro.
func Juntar(programa []byte, g Grupo) ([]byte, error) {
	if _, resto := separar(programa); resto != nil {
		programa = resto // já tinha um grupo: troca
	}
	b, err := json.Marshal(g)
	if err != nil {
		return nil, err
	}
	out := bytes.Clone(programa)
	out = append(out, b...)
	out = binary.LittleEndian.AppendUint32(out, uint32(len(b)))
	return append(out, marca...), nil
}

func separar(b []byte) (dados, resto []byte) {
	if !bytes.HasSuffix(b, marca) {
		return nil, nil
	}
	fim := len(b) - len(marca) - 4
	if fim < 0 {
		return nil, nil
	}
	n := int(binary.LittleEndian.Uint32(b[fim:]))
	if n > 64<<10 || n > fim {
		return nil, nil
	}
	return b[fim-n : fim], b[:fim-n]
}

// Ler procura o grupo no fim do arquivo do programa.
func Ler(r io.ReaderAt, tamanho int64) (Grupo, bool) {
	n := min(tamanho, 68<<10)
	b := make([]byte, n)
	if _, err := r.ReadAt(b, tamanho-n); err != nil && err != io.EOF {
		return Grupo{}, false
	}
	dados, _ := separar(b)
	var g Grupo
	if dados == nil || json.Unmarshal(dados, &g) != nil || len(g.Segredo) != 64 {
		return Grupo{}, false
	}
	return g, true
}
