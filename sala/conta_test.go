package sala

import (
	"strings"
	"testing"
	"time"
)

func TestConta(t *testing.T) {
	t.Parallel()
	pasta := t.TempDir()
	s, srv := montar(t, pasta)
	s.MudarLivre(false)
	motivo := func(e m) any { t.Helper(); return ligar(t, srv, e).quero("recusado")["motivo"] }
	conv := s.Convite()

	if v := motivo(m{"modo": "criar", "nome": "Bia", "prova": provaDe("gato-azul-7")}); v != "convite" {
		t.Error("criou conta sem convite: ", v)
	}
	for _, ruim := range []string{"", "123456", strings.Repeat("g", 64), provaDe("x") + "0"} {
		if v := motivo(m{"modo": "criar", "nome": "Bianca", "prova": ruim, "convite": conv}); v != "fraca" {
			t.Errorf("aceitou a prova %q: %v", ruim, v)
		}
	}
	if v := motivo(m{"modo": "criar", "nome": " ", "prova": provaDe("gato-azul-7"), "convite": conv}); v != "nome" {
		t.Error(v)
	}
	bia := ligar(t, srv, m{"modo": "criar", "nome": "Bia", "prova": provaDe("gato-azul-7"), "convite": conv})
	ola := bia.quero("ola")
	p := s.porNome("Bia")
	if p == nil || p.Visita || !strings.HasPrefix(p.Conta, "v1$") || strings.Contains(p.Conta, provaDe("gato-azul-7")) {
		t.Fatalf("%+v", p)
	}
	// O aparelho volta sozinho; outro entra com a senha, sem convite.
	if ligar(t, srv, m{"token": ola["token"]}).quero("ola")["eu"] != ola["eu"] {
		t.Error("o aparelho não voltou para a conta")
	}
	cel := ligar(t, srv, m{"modo": "conta", "nome": "bia", "prova": provaDe("gato-azul-7")})
	olaCel := cel.quero("ola")
	if olaCel["eu"] != ola["eu"] {
		t.Error("entrou em outra conta")
	}
	// Ninguém mais usa o nome, nem dizendo que é a pessoa.
	for _, e := range []m{{"modo": "criar", "nome": "BIA", "prova": provaDe("outra-coisa"), "convite": conv, "souEu": true}, {"nome": "Bia", "convite": conv, "souEu": true}} {
		if v := motivo(e); v != "temconta" {
			t.Error("pegou o nome de uma conta: ", v)
		}
	}
	if a, b := motivo(m{"modo": "conta", "nome": "Ninguem", "prova": provaDe("gato-azul-7")}), motivo(m{"modo": "conta", "nome": "Bia", "prova": provaDe("errada-1")}); a != "senha" || b != "senha" {
		t.Error("a resposta não pode dizer se o nome existe: ", a, b)
	}

	// Trocar a senha derruba os outros aparelhos, menos este.
	bia.manda(m{"t": "conta.senha", "provaAtual": provaDe("errada"), "prova": provaDe("nova-senha-9")})
	if v := bia.quero("conta"); v["erro"] != "senha" {
		t.Error(v)
	}
	bia.manda(m{"t": "conta.senha", "provaAtual": provaDe("gato-azul-7"), "prova": provaDe("nova-senha-9")})
	if v := bia.quero("conta"); v["erro"] != nil {
		t.Error(v)
	}
	ligar(t, srv, m{"token": ola["token"]}).quero("ola")
	if v := motivo(m{"token": olaCel["token"]}); v != "convite" {
		t.Error("aparelho antigo continuou dentro: ", v)
	}
	// Sair da conta esquece o aparelho.
	bia.manda(m{"t": "conta.sair"})
	bia.quero("conta.saiu")
	if v := motivo(m{"token": ola["token"]}); v != "convite" {
		t.Error("continuou dentro depois de sair: ", v)
	}

	// Muitos erros travam a senha, até a certa; o dono destrava com uma nova.
	for range 5 {
		motivo(m{"modo": "conta", "nome": "Bia", "prova": provaDe("chute-123")})
	}
	if v := motivo(m{"modo": "conta", "nome": "Bia", "prova": provaDe("nova-senha-9")}); v != "espera" {
		t.Error("não travou: ", v)
	}
	dono := ligar(t, srv, m{"nome": "Paulo", "chave": s.Chave()})
	dono.quero("ola")
	caio := ligar(t, srv, m{"modo": "criar", "nome": "Caio", "prova": provaDe("pipoca-88"), "convite": conv})
	caio.quero("ola")
	caio.manda(m{"t": "conta.nova", "pessoa": p.ID, "prova": provaDe("golpe")})
	if caio.espera("senha.provisoria", 400*time.Millisecond) != nil {
		t.Error("quem não é dono trocou a senha de outro")
	}
	dono.manda(m{"t": "conta.nova", "pessoa": p.ID, "prova": provaDe("nova-1")})
	dono.quero("senha.provisoria")
	if ligar(t, srv, m{"modo": "conta", "nome": "Bia", "prova": provaDe("nova-1")}).quero("ola")["eu"] != p.ID {
		t.Error("a senha nova não entrou")
	}

	// O dono cria senha e entra como dono no celular, sem a chave.
	dono.manda(m{"t": "conta.senha", "prova": provaDe("dono-forte-1")})
	dono.quero("conta")
	if v := ligar(t, srv, m{"modo": "conta", "nome": "Paulo", "prova": provaDe("dono-forte-1")}).quero("ola"); !s.pessoa(v["eu"].(string)).Dono {
		t.Error("entrou sem ser dono")
	}
	// Convidado vira conta sem sair da sala.
	v := ligar(t, srv, m{"convite": conv})
	id := v.quero("ola")["eu"].(string)
	v.manda(m{"t": "conta.senha", "nome": "Caio", "prova": provaDe("tentativa-1")})
	if e := v.quero("conta")["erro"]; e != "temconta" {
		t.Error(e)
	}
	v.manda(m{"t": "conta.senha", "nome": "Duda", "prova": provaDe("tentativa-1")})
	if e := v.quero("conta")["erro"]; e != nil || s.pessoa(id).Nome != "Duda" || s.pessoa(id).Visita {
		t.Error(e, s.pessoa(id))
	}
	// Reabrindo o programa, as contas continuam.
	_, srv2 := montar(t, pasta)
	ligar(t, srv2, m{"modo": "conta", "nome": "Duda", "prova": provaDe("tentativa-1")}).quero("ola")
}

// O mesmo resumo que a versão da nuvem faz, para as duas guardarem a senha do mesmo jeito.
func TestContaFormato(t *testing.T) {
	if !confere("v1$00ff$"+resumo("00ff"+provaDe("x")), provaDe("x")) || confere("v1$00ff$"+resumo("00ff"+provaDe("x")), provaDe("y")) || confere("", "") || confere("v1$$", "x") {
		t.Error("formato da conta")
	}
}

// Quem esqueceu a senha erra 5 vezes no próprio PC; a provisória do dono tem de entrar ali.
func TestProvisoriaDestrava(t *testing.T) {
	t.Parallel()
	s, srv := montar(t, t.TempDir())
	ana, ola := criar(t, s, srv, "Ana", "certa")
	ana.ws.CloseNow()
	dono := ligar(t, srv, m{"nome": "Paulo", "chave": s.Chave()})
	dono.quero("ola")
	entrar := func(senha string) *cliente {
		return ligar(t, srv, m{"modo": "conta", "nome": "Ana", "prova": provaDe(senha), "aparelho": "aparelho-de-Ana-0123456789"})
	}
	for range errosLivres {
		entrar("errada").quero("recusado")
	}
	dono.manda(m{"t": "conta.nova", "pessoa": ola["eu"], "prova": provaDe("provisoria")})
	dono.quero("senha.provisoria")
	entrar("provisoria").quero("ola")
}
