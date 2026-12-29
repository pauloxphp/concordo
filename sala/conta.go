package sala

import (
	"errors"
	"maps"
	"slices"
	"strings"
	"time"
)

// Conta é o nome mais uma senha. Quem tem conta entra de qualquer aparelho e
// ninguém mais usa o nome.
//
// A senha nunca chega aqui. A página faz 600 mil voltas de PBKDF2 com o sal da
// sala (web/conta.js) e manda só o resultado, a prova. A sala guarda um resumo da
// prova com outro sal: v1$sal$resumo, igual na versão da nuvem.

const errosLivres = 5

func fazerConta(prova string) string {
	sal := novoID()
	return "v1$" + sal + "$" + resumo(sal+prova)
}

func confere(conta, prova string) bool {
	ps := strings.Split(conta, "$")
	return len(ps) == 3 && ps[0] == "v1" && igual(ps[2], resumo(ps[1]+prova))
}

// provaValida diz se o texto tem a cara do que a página calcula.
func provaValida(p string) bool {
	return len(p) == 64 && strings.Trim(p, "0123456789abcdef") == ""
}

type tentativas struct {
	erros int
	ate   time.Time
}

// tentar gasta uma tentativa de senha da pessoa. Depois da quinta errada, espera
// 1, 2, 4... até 60 minutos. Cada aparelho que já entrou na conta tem sua própria
// contagem; assim, quem só sabe o nome não tranca o dono da conta.
func (s *Sala) tentar(p *Pessoa, aparelho, prova string) error {
	k := p.ID
	if slices.Contains(p.Aparelhos, aparelho) {
		k += aparelho
	}
	t := s.erros[k]
	if t == nil {
		t = &tentativas{}
	}
	if time.Now().Before(t.ate) {
		return errors.New("espera")
	}
	if confere(p.Conta, prova) {
		delete(s.erros, k)
		return nil
	}
	s.erros[k] = t
	t.erros++
	if n := t.erros - errosLivres; n >= 0 {
		t.ate = time.Now().Add(min(time.Hour, time.Minute<<min(n, 6)))
	}
	return errSenha
}

// tirarQuemNaoTemMais desliga os aparelhos que estão dentro com um acesso que não vale
// mais, porque a senha mudou.
func (s *Sala) tirarQuemNaoTemMais(p *Pessoa) {
	for sid, o := range s.conexoes {
		if o.p != p || slices.Contains(p.Senhas, o.tk) {
			continue
		}
		o.mandar(m{"t": "recusado", "motivo": "senhaMudou"})
		o.voz = nil
		delete(s.conexoes, sid)
		if o.fora.IsZero() {
			time.AfterFunc(time.Second, o.fechar)
		}
	}
}

var errSenha = errors.New("senha")

// comSenha entra numa conta que já existe. Não precisa de convite.
func (s *Sala) comSenha(r *recado, aparelho string) (*Pessoa, error) {
	p := s.porNome(limpar(r.Nome, maxNome))
	if p == nil || p.Conta == "" {
		return nil, errSenha
	}
	return p, s.tentar(p, aparelho, r.Prova)
}

// trocarSenha cria ou troca a senha de quem já está dentro.
func (s *Sala) trocarSenha(c *conexao, r *recado) {
	nao := func(motivo string) { c.mandar(m{"t": "conta", "erro": motivo}) }
	if c.p.Conta != "" {
		if err := s.tentar(c.p, c.aparelho, r.ProvaAtual); err != nil {
			nao(err.Error())
			return
		}
	}
	nome := c.p.Nome
	if c.p.Visita {
		nome = limpar(r.Nome, maxNome)
	}
	switch o := s.porNome(nome); {
	case nome == "":
		nao("nome")
		return
	case o != nil && o != c.p:
		nao("temconta")
		return
	case !provaValida(r.Prova):
		nao("fraca")
		return
	}
	c.p.Conta, c.p.Nome, c.p.Visita = fazerConta(r.Prova), nome, false
	c.p.Senhas = []string{c.tk} // os outros aparelhos vão precisar da senha nova
	s.tirarQuemNaoTemMais(c.p)
	s.gravarEMudar()
	c.mandar(m{"t": "conta"}) // só depois de gravado
}

// senhaProvisoria é para quem esqueceu: a página do dono sorteia uma senha, ele
// passa para a pessoa e ela troca depois.
func (s *Sala) senhaProvisoria(c *conexao, r *recado) {
	p := s.pessoa(r.Pessoa)
	if p == nil || p.Dono || !provaValida(r.Prova) {
		return
	}
	p.Conta, p.Senhas, p.Visita = fazerConta(r.Prova), nil, false
	maps.DeleteFunc(s.erros, func(k string, _ *tentativas) bool { return strings.HasPrefix(k, p.ID) })
	s.tirarQuemNaoTemMais(p)
	s.gravarEMudar()
	c.mandar(m{"t": "senha.provisoria", "pessoa": p.ID})
}

// sairDaConta esquece só este aparelho.
func (s *Sala) sairDaConta(c *conexao) {
	c.p.Senhas = slices.DeleteFunc(c.p.Senhas, func(x string) bool { return x == c.tk })
	s.gravar()
	c.mandar(m{"t": "conta.saiu"})
}
