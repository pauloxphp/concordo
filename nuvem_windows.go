package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log"
	"os"
	"path/filepath"
	"time"

	"concordo/amigos"
	"concordo/nuvem"
)

// ---- Sala na conta Cloudflare do dono ----

func (p *programa) arquivoNuvem() string { return filepath.Join(p.pasta, "nuvem.json") }

func (p *programa) lerNuvem() (*nuvem.Servidor, error) {
	b, err := os.ReadFile(p.arquivoNuvem())
	if os.IsNotExist(err) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	s := &nuvem.Servidor{}
	return s, json.Unmarshal(b, s)
}

// criarNaNuvem usa a chave que está copiada para instalar ou atualizar a sala.
func (p *programa) criarNaNuvem() {
	chave, err := nuvem.LimparChave(textoCopiado(p.j.hwnd))
	if err != nil {
		p.erroNuvem = err.Error()
		return
	}
	p.erroNuvem, p.criando = "", true
	grupo, segredo, atual := "", "", p.nv
	if p.s != nil {
		g := p.s.Amigos("")
		grupo, segredo = g.Nome, g.Segredo
	} else {
		grupo, segredo = p.est.Grupo, p.est.Segredo
	}
	go func() {
		ctx, fim := context.WithTimeout(context.Background(), 3*time.Minute)
		defer fim()
		s, err := nuvem.Publicar(ctx, chave, paginas(), versao, grupo, segredo, atual)
		if err == nil {
			var b []byte
			if b, err = json.MarshalIndent(s, "", "  "); err == nil {
				err = os.WriteFile(p.arquivoNuvem(), b, 0o600)
			}
		}
		p.j.noJanela(func() {
			p.criando = false
			if err != nil {
				log.Print("criando na nuvem: ", err)
				p.erroNuvem = nuvem.Explicar(err)
				return
			}
			log.Print("sala na nuvem em ", s.Endereco)
			copiarTexto(p.j.hwnd, "") // a chave não fica na área de transferência
			p.assistente = false
			if p.desligarLocal != nil {
				p.desligarLocal()
			}
			if atual == nil {
				fecharSala()
			}
			p.usarNuvem(s, atual == nil)
		})
	}()
}

// usarNuvem passa a janela para a sala da nuvem e a acompanha.
func (p *programa) usarNuvem(s *nuvem.Servidor, nova bool) {
	primeira := p.nv == nil
	p.nv, p.nova, p.vistoEm, p.erroVer = s, nova, time.Time{}, false
	acordado(false)
	if primeira {
		go p.acompanhar()
	} else {
		p.verAgora()
	}
}

func (p *programa) verAgora() {
	select {
	case p.olhar <- struct{}{}:
	default:
	}
}

func (p *programa) acompanhar() {
	existe := false
	for {
		var s *nuvem.Servidor
		var nova, escondida bool
		espera := make(chan struct{})
		p.j.noJanela(func() {
			s, nova, escondida = p.nv, p.nova, u32("IsIconic", p.j.hwnd) != 0
			close(espera)
		})
		<-espera
		pausa := 15 * time.Second
		if !escondida {
			ctx, fim := context.WithTimeout(context.Background(), 15*time.Second)
			if nova && !existe {
				existe = s.EnderecoExiste(ctx)
			}
			if !nova || existe {
				e, err := s.Ver(ctx)
				p.guardarEstado(e, err)
			}
			if nova {
				pausa = 5 * time.Second
			}
			fim()
		}
		select {
		case <-time.After(pausa):
		case <-p.olhar:
		}
	}
}

func (p *programa) guardarEstado(e nuvem.Estado, err error) {
	if err != nil {
		log.Print("vendo a sala na nuvem: ", err)
	}
	p.j.noJanela(func() {
		p.erroVer = err != nil
		if err == nil {
			p.est, p.vistoEm, p.nova, p.gente = e, time.Now(), false, e.Presentes
		}
	})
}

func (p *programa) livreNaNuvem(livre bool) {
	s := p.nv
	p.est.Livre = livre
	go func() {
		ctx, fim := context.WithTimeout(context.Background(), 15*time.Second)
		defer fim()
		p.guardarEstado(s.MudarLivre(ctx, livre))
	}()
}

// grupoAtual é o que vai dentro do programa dos amigos.
func (p *programa) grupoAtual() amigos.Grupo {
	if p.nv == nil {
		return p.s.Amigos(p.aj.Quadro)
	}
	h := sha256.Sum256([]byte("grupo/" + p.nv.Chave))
	return amigos.Grupo{ID: hex.EncodeToString(h[:8]), Nome: p.est.Grupo, Segredo: p.est.Segredo, Endereco: p.nv.Endereco}
}

func (p *programa) fazerProgramaDosAmigos() {
	g := p.grupoAtual()
	p.fazendo, p.erroProg, p.progPronto = true, "", ""
	go func() {
		onde, err := criarProgramaDosAmigos(g, p.pasta)
		p.j.noJanela(func() {
			p.fazendo = false
			if err != nil {
				log.Print("programa dos amigos: ", err)
				p.erroProg = "Não deu para gravar o programa: " + err.Error()
				return
			}
			p.progPronto = onde
			mostrarArquivo(onde)
		})
	}()
}

// ---- Telas ----

// escolherLugar aparece na primeira vez: a sala vai para a nuvem ou fica neste PC?
func (p *programa) escolherLugar(t *tela, x, y, larg float64) {
	k := t.tema
	t.texto(ret{x, y, larg, 24}, "Onde a sala vai ficar?", fonte{17, 600}, k.texto, dtLeft)
	y += 38
	cartao := func(id, titulo, texto, acao string, cheio bool, f func()) {
		_, a := t.medir(texto, fNormal, larg-36)
		alt := 18 + 24 + 6 + a + 16 + 42 + 18
		t.caixa(ret{x, y, larg, alt}, 10, k.cartao)
		t.borda(ret{x, y, larg, alt}, 10, 1, k.borda)
		t.texto(ret{x + 18, y + 18, larg - 36, 24}, titulo, fSecao, k.texto, dtLeft)
		t.paragrafo(x+18, y+48, larg-36, texto, fNormal, k.suave)
		t.botao(id, ret{x + 18, y + 48 + a + 16, larg - 36, 42}, acao, cheio, k.marca, f)
		y += alt + 16
	}
	cartao("nuvem", "Na nuvem, de graça", "No ar 24 horas, mesmo com o seu PC desligado. Precisa de uma conta grátis na Cloudflare, sem cartão. Leva uns 5 minutos, só uma vez.", "Criar na nuvem", true, func() { p.assistente = true })
	cartao("aqui", "Neste PC", "Não precisa de conta. A sala só funciona com este programa aberto. Baixa o cloudflared, programa gratuito da Cloudflare que leva a sala até a internet.", "Usar este PC", false, p.baixar)
	aviso, c := "Já usava a Resenha? Não crie outra sala: feche o programa e extraia o Concordo na mesma pasta dela, onde está a pasta \"dados\".", k.suave
	if p.sit.texto != "" {
		aviso, c = p.sit.texto, k.perigo
	}
	t.paragrafo(x, y, larg, aviso, fPequena, c)
}

func (p *programa) desenharAssistente(t *tela, x, y, larg float64) {
	k := t.tema
	titulo := "Criar a sala na nuvem"
	if p.nv != nil {
		titulo = "Atualizar a sala na nuvem"
	}
	t.texto(ret{x, y, larg, 24}, titulo, fonte{17, 600}, k.texto, dtLeft)
	y += 40
	passo := func(n, titulo, texto, acao string, cheio bool, f func()) {
		const col = 34
		t.caixa(ret{x, y, 24, 24}, 12, mistura(k.fundo, k.marca, .22))
		t.texto(ret{x, y, 24, 24}, n, fSecao, k.texto, dtCenter)
		t.texto(ret{x + col, y, larg - col, 24}, titulo, fSecao, k.texto, dtLeft)
		a := t.paragrafo(x+col, y+28, larg-col, texto, fNormal, k.suave)
		t.botao("passo"+n, ret{x + col, y + 28 + a + 12, larg - col, 40}, acao, cheio, k.marca, f)
		y += 28 + a + 12 + 40 + 22
	}
	passo("1", "Entre na Cloudflare", "Crie a conta grátis (ou entre na sua) e confirme o e-mail que eles mandam.", "Abrir o site da Cloudflare", false, func() { abrirSite("https://dash.cloudflare.com/sign-up") })
	passo("2", "Gere a chave de acesso", "As opções já vêm marcadas. Vá até o fim da página, clique em Continue to summary, depois em Create token e em Copy.", "Abrir a página da chave", false, func() { abrirSite(nuvem.PaginaDaChave) })
	fazer, nome := p.criarNaNuvem, "Já copiei a chave, criar a sala"
	if p.nv != nil {
		nome = "Já copiei a chave, atualizar"
	}
	if p.criando {
		fazer, nome = nil, "Criando a sala, espere um pouco..."
	}
	texto := "O programa lê a chave copiada, cria a sala e não guarda a chave."
	if p.nv == nil && p.sit.fase != fSemPrograma {
		texto += " As conversas deste PC não vão junto."
	}
	passo("3", "Volte aqui com a chave copiada", texto, nome, true, fazer)
	if p.erroNuvem != "" {
		t.paragrafo(x, y-4, larg, p.erroNuvem, fNormal, k.perigo)
	}
	if !p.criando {
		t.botao("voltar", ret{x, t.j.alt - 84, 110, 36}, "Voltar", false, 0, func() { p.assistente, p.erroNuvem = false, "" })
	}
}
