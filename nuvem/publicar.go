package nuvem

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"mime/multipart"
	"net/http"
	"net/textproto"
	"net/url"
	"strings"
	"time"
)

// Trocados só na montagem de teste (go build -ldflags "-X ...").
var (
	API     = "https://api.cloudflare.com/client/v4"
	formato = "https://%s.%s.workers.dev"
)

// PaginaDaChave abre o site da Cloudflare com as permissões já escolhidas.
const PaginaDaChave = "https://dash.cloudflare.com/profile/api-tokens?permissionGroupKeys=" +
	"%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22account_settings%22%2C%22type%22%3A%22read%22%7D%5D" +
	"&accountId=%2A&zoneId=all&name=Concordo"

// A Cloudflare barra programas que não se identificam.
const agente = "Concordo/2 (sala de amigos)"

const compatibilidade = "2026-12-01"

// Servidor é a sala que está na nuvem, do ponto de vista do dono.
type Servidor struct {
	Endereco string `json:"endereco"`
	Chave    string `json:"chave_do_dono"`
	Nome     string `json:"nome_na_cloudflare"`
}

type erroAPI struct {
	Status, Codigo int
	Texto          string
}

func (e *erroAPI) Error() string {
	return fmt.Sprintf("a Cloudflare respondeu %d (código %d): %s", e.Status, e.Codigo, e.Texto)
}

// Explicar troca os erros mais comuns por uma orientação.
func Explicar(err error) string {
	var e *erroAPI
	if errors.As(err, &e) {
		switch {
		case e.Codigo == 10034:
			return "Falta confirmar o e-mail da conta: abra a mensagem que a Cloudflare mandou, clique no link e tente de novo."
		case e.Status == 401 || e.Status == 403 || e.Codigo == 6003 || e.Codigo == 9109 || e.Codigo == 10000:
			return "A Cloudflare não aceitou a chave. Gere outra pelo passo 2 e copie de novo."
		}
		return "Não deu certo: " + e.Error()
	}
	var u *url.Error
	if errors.As(err, &u) {
		return "Sem conexão com a Cloudflare. Confira a internet e tente de novo."
	}
	return err.Error()
}

type conta struct {
	token string
	http  http.Client
}

func (c *conta) pedir(ctx context.Context, metodo, caminho, tipo string, corpo []byte, para any) error {
	req, err := http.NewRequestWithContext(ctx, metodo, API+caminho, bytes.NewReader(corpo))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	req.Header.Set("User-Agent", agente)
	if tipo != "" {
		req.Header.Set("Content-Type", tipo)
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	var r struct {
		Success bool
		Errors  []struct {
			Code    int
			Message string
		}
		Result json.RawMessage
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, 8<<20))
	if err != nil {
		return err
	}
	if json.Unmarshal(b, &r) != nil || !r.Success || resp.StatusCode/100 != 2 {
		e := &erroAPI{Status: resp.StatusCode, Texto: http.StatusText(resp.StatusCode)}
		if len(r.Errors) > 0 {
			e.Codigo, e.Texto = r.Errors[0].Code, r.Errors[0].Message
		}
		return e
	}
	if para == nil {
		return nil
	}
	return json.Unmarshal(r.Result, para)
}

func (c *conta) json(ctx context.Context, metodo, caminho string, corpo, para any) error {
	b, err := json.Marshal(corpo)
	if err != nil {
		return err
	}
	return c.pedir(ctx, metodo, caminho, "application/json", b, para)
}

// LimparChave aceita a chave como veio da área de transferência.
func LimparChave(s string) (string, error) {
	s = strings.TrimSpace(s)
	if len(s) < 20 || len(s) > 300 || strings.ContainsFunc(s, func(r rune) bool {
		return !(r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9' || r == '_' || r == '-' || r == '.')
	}) {
		return "", errors.New("O que está copiado não parece a chave. Na página da Cloudflare, clique em Copy ao lado dela e volte aqui.")
	}
	return s, nil
}

func aleatorio(n int) string {
	b := make([]byte, n)
	rand.Read(b)
	return hex.EncodeToString(b)
}

// Publicar põe a sala na conta dona do token, ou atualiza a que já está lá
// (atual), sem apagar nada do que ela guarda. O token não fica gravado.
func Publicar(ctx context.Context, token string, web fs.FS, versao, grupo, segredo string, atual *Servidor) (*Servidor, error) {
	c := &conta{token: token, http: http.Client{Timeout: 90 * time.Second}}

	var contas []struct{ ID, Name string }
	if err := c.pedir(ctx, http.MethodGet, "/accounts?per_page=50", "", nil, &contas); err != nil {
		return nil, err
	}
	switch len(contas) {
	case 0:
		return nil, errors.New("Essa chave não alcança nenhuma conta. Gere outra pelo passo 2, sem mudar as opções.")
	case 1:
	default:
		// Publicar na conta errada (a do trabalho, por exemplo) seria pior que parar.
		return nil, fmt.Errorf("Essa chave alcança %d contas. Gere outra e, em Account Resources, escolha só a conta onde a sala vai ficar.", len(contas))
	}
	base := "/accounts/" + url.PathEscape(contas[0].ID) + "/workers"

	sub, err := c.subdominio(ctx, base)
	if err != nil {
		return nil, err
	}
	s := &Servidor{Nome: "concordo", Chave: aleatorio(16)}
	if atual != nil {
		*s = *atual
	}
	novo, err := c.conferirNome(ctx, base, s)
	if err != nil {
		return nil, err
	}
	s.Endereco = fmt.Sprintf(formato, s.Nome, sub)

	meta := map[string]any{
		"main_module": "worker.js", "compatibility_date": compatibilidade,
		"bindings": []map[string]string{
			{"type": "durable_object_namespace", "name": "SALA", "class_name": "Sala"},
			{"type": "secret_text", "name": "CHAVE", "text": s.Chave},
			{"type": "secret_text", "name": "SEGREDO", "text": segredo},
			{"type": "plain_text", "name": "GRUPO", "text": grupo},
			{"type": "plain_text", "name": "VERSAO", "text": versao},
		},
	}
	if novo {
		meta["migrations"] = map[string]any{"new_tag": "v1", "steps": []any{map[string]any{"new_sqlite_classes": []string{"Sala"}}}}
	}
	tipo, corpo, err := formulario(meta, web)
	if err != nil {
		return nil, err
	}
	script := base + "/scripts/" + s.Nome
	if err := c.pedir(ctx, http.MethodPut, script, tipo, corpo, nil); err != nil {
		return nil, err
	}
	if err := c.json(ctx, http.MethodPost, script+"/subdomain", map[string]bool{"enabled": true, "previews_enabled": false}, nil); err != nil {
		return nil, err
	}
	return s, nil
}

// subdominio devolve o endereço grátis da conta, criando um se ela for nova.
func (c *conta) subdominio(ctx context.Context, base string) (string, error) {
	var r struct{ Subdomain string }
	err := c.pedir(ctx, http.MethodGet, base+"/subdomain", "", nil, &r)
	var e *erroAPI
	if err == nil && r.Subdomain != "" {
		return r.Subdomain, nil
	}
	if err != nil && !(errors.As(err, &e) && e.Codigo == 10007) {
		return "", err
	}
	for range 4 {
		nome := "turma-" + aleatorio(3)
		err = c.json(ctx, http.MethodPut, base+"/subdomain", map[string]string{"subdomain": nome}, &r)
		if err == nil {
			return nome, nil
		}
		if !errors.As(err, &e) || e.Codigo != 10031 { // 10031 = já é de outra pessoa
			return "", err
		}
	}
	return "", err
}

// conferirNome evita passar por cima de outro programa da conta com o mesmo nome.
// novo = a sala ainda não existe lá.
func (c *conta) conferirNome(ctx context.Context, base string, s *Servidor) (novo bool, err error) {
	var ex struct {
		Bindings []struct {
			Type  string
			Class string `json:"class_name"`
		}
	}
	err = c.pedir(ctx, http.MethodGet, base+"/scripts/"+s.Nome+"/settings", "", nil, &ex)
	var e *erroAPI
	if errors.As(err, &e) && e.Status == http.StatusNotFound {
		return true, nil
	}
	if err != nil {
		return false, err
	}
	for _, b := range ex.Bindings {
		if b.Type == "durable_object_namespace" && b.Class == "Sala" {
			return false, nil
		}
	}
	s.Nome = "concordo-" + aleatorio(3)
	return true, nil
}

func formulario(meta any, web fs.FS) (string, []byte, error) {
	var b bytes.Buffer
	f := multipart.NewWriter(&b)
	parte := func(nome, arquivo, tipo string, dados []byte) {
		d := `form-data; name="` + nome + `"`
		if arquivo != "" {
			d += `; filename="` + arquivo + `"`
		}
		w, _ := f.CreatePart(textproto.MIMEHeader{"Content-Disposition": {d}, "Content-Type": {tipo}})
		w.Write(dados)
	}
	j, err := json.Marshal(meta)
	if err != nil {
		return "", nil, err
	}
	parte("metadata", "", "application/json", j)
	ms, err := Modulos(web)
	if err != nil {
		return "", nil, err
	}
	for _, m := range ms {
		parte(m.Nome, m.Nome, m.Tipo, m.Dados)
	}
	f.Close()
	return f.FormDataContentType(), b.Bytes(), nil
}

// ---- Sala no ar ----

// Estado é o que o dono vê na janela do programa.
type Estado struct {
	Grupo     string
	Segredo   string
	Convite   string
	Livre     bool
	Presentes []string
	Versao    string
}

var cliente = http.Client{Timeout: 12 * time.Second}

// Ver pergunta como está a sala.
func (s *Servidor) Ver(ctx context.Context) (Estado, error) { return s.dono(ctx, http.MethodGet, nil) }

// MudarLivre liga ou desliga a entrada só com o endereço.
func (s *Servidor) MudarLivre(ctx context.Context, livre bool) (Estado, error) {
	return s.dono(ctx, http.MethodPost, map[string]bool{"livre": livre})
}

func (s *Servidor) dono(ctx context.Context, metodo string, corpo any) (e Estado, err error) {
	b, _ := json.Marshal(corpo)
	req, err := http.NewRequestWithContext(ctx, metodo, s.Endereco+"/dono", bytes.NewReader(b))
	if err != nil {
		return e, err
	}
	req.Header.Set("X-Chave", s.Chave)
	req.Header.Set("User-Agent", agente)
	resp, err := cliente.Do(req)
	if err != nil {
		return e, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return e, fmt.Errorf("a sala respondeu %s", resp.Status)
	}
	return e, json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&e)
}

// EnderecoExiste pergunta ao DNS da Cloudflare se o endereço novo já foi criado.
// Perguntar cedo demais ao Windows faria ele lembrar por um bom tempo que não existe.
func (s *Servidor) EnderecoExiste(ctx context.Context) bool {
	u, err := url.Parse(s.Endereco)
	if err != nil {
		return false
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, "https://cloudflare-dns.com/dns-query?type=A&name="+url.QueryEscape(u.Hostname()), nil)
	if err != nil {
		return false
	}
	req.Header.Set("Accept", "application/dns-json")
	resp, err := cliente.Do(req)
	if err != nil {
		return true // sem como saber por aqui: tenta direto
	}
	defer resp.Body.Close()
	var r struct{ Answer []any }
	return json.NewDecoder(io.LimitReader(resp.Body, 1<<16)).Decode(&r) != nil || len(r.Answer) > 0
}
