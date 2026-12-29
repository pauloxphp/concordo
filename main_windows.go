package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"runtime/debug"
	"strings"
	"sync"
	"time"

	"concordo/nuvem"
	"concordo/sala"

	"golang.org/x/sys/windows"
)

var (
	nomeClasse = "Concordo"

	fTitulo  = fonte{26, 600}
	fSecao   = fonte{15, 600}
	fNormal  = fonte{14, 400}
	fPequena = fonte{13, 400}
)

func recado(s string) {
	windows.MessageBox(0, windows.StringToUTF16Ptr(s), windows.StringToUTF16Ptr("Concordo"), windows.MB_ICONWARNING)
}

// pastaDeDados fica ao lado do programa, para levar a sala junto ao mudar de PC.
// Se ali não der para gravar, usa a pasta de aplicativos da pessoa.
func pastaDeDados() (string, error) {
	var tentar []string
	if exe, err := os.Executable(); err == nil {
		tentar = append(tentar, filepath.Join(filepath.Dir(exe), "dados"))
	}
	if d, err := os.UserConfigDir(); err == nil {
		tentar = append(tentar, pastaDoPrograma(d))
	}
	var ultimo error
	for _, p := range tentar {
		if ultimo = os.MkdirAll(p, 0o700); ultimo != nil {
			continue
		}
		f, err := os.CreateTemp(p, "teste")
		if ultimo = err; err == nil {
			f.Close()
			os.Remove(f.Name())
			return p, nil
		}
	}
	return "", ultimo
}

// pastaDoPrograma fica com o nome antigo em quem já usava, para não perder nada.
func pastaDoPrograma(base string) string {
	if antiga := filepath.Join(base, "Resenha"); temPasta(antiga) {
		return antiga
	}
	return filepath.Join(base, "Concordo")
}

// anotarEm começa um registro novo e guarda o anterior: depois de um defeito, a pessoa
// abre o programa de novo antes de alguém ler o motivo.
func anotarEm(arq string) {
	os.Rename(arq, arq+".anterior")
	if f, err := os.Create(arq); err == nil {
		log.SetOutput(f)
		debug.SetCrashOutput(f, debug.CrashOptions{}) // sem console, um defeito só aparece aqui
	}
}

func temPasta(p string) bool { i, err := os.Stat(p); return err == nil && i.IsDir() }

// ajustes é o arquivo opcional ajustes.json, para quem tem um endereço fixo.
type ajustes struct {
	Endereco string `json:"endereco"`    // https://sala.meudominio.com
	Token    string `json:"token_tunel"` // do túnel criado na conta Cloudflare
	Porta    int    `json:"porta"`
	Quadro   string `json:"quadro"` // servidor ntfy próprio, no lugar do ntfy.sh
}

type programa struct {
	j         *janela
	s         *sala.Sala
	pasta     string
	local     string // http://localhost:porta
	alvo      string
	aj        ajustes
	sit       situacao
	gente     []string
	copiado   time.Time
	saindo    bool
	escondida bool // a janela do programa foi fechada, mas a da sala ainda precisa dele
	quadros   int
	rolagem   int

	vigia  vigiaSala
	entrou time.Time // de quando pediu a janela da sala, até ela aparecer

	desligarLocal func()
	ctxLocal      context.Context

	// Sala na nuvem (nv != nil)
	nv         *nuvem.Servidor
	est        nuvem.Estado
	nova       bool // o endereço acabou de ser criado e ainda não respondeu
	vistoEm    time.Time
	erroVer    bool
	olhar      chan struct{}
	assistente bool
	criando    bool
	erroNuvem  string

	// Programa dos amigos
	fazendo    bool
	progPronto string
	erroProg   string
}

func main() {
	runtime.LockOSThread() // a janela pertence a esta thread
	abrir := abrirTudo
	if g, ok := meuGrupo(); ok {
		abrir = func() error { return modoAmigo(g) }
	}
	if err := abrir(); err != nil {
		recado("O Concordo não abriu: " + err.Error())
	}
}

func abrirTudo() error {
	if jaAberto() {
		return nil
	}
	if resenhaAberta("") {
		return errors.New("a versão antiga, Resenha, está aberta. Feche ela e abra o Concordo de novo")
	}
	p := &programa{j: &janela{}, olhar: make(chan struct{}, 1)}
	var err error
	if p.pasta, err = pastaDeDados(); err != nil {
		return fmt.Errorf("sem lugar para guardar a sala: %w", err)
	}
	anotarEm(filepath.Join(p.pasta, "concordo.log"))
	log.Printf("Concordo %s, criado por %s", versao, autor)
	if b, err := os.ReadFile(filepath.Join(p.pasta, "ajustes.json")); err == nil {
		if err := json.Unmarshal(b, &p.aj); err != nil {
			return fmt.Errorf("o arquivo ajustes.json tem um erro: %w", err)
		}
		p.aj.Endereco = strings.TrimRight(p.aj.Endereco, "/")
	}
	nv, err := p.lerNuvem()
	if err != nil {
		return fmt.Errorf("o arquivo nuvem.json não abriu: %w", err)
	}

	p.j.desenhar, p.j.fechar, p.j.tick = p.desenhar, p.fechar, func() {
		if p.quadros++; p.quadros%3 == 0 {
			if aberta := p.salaAberta(); p.escondida {
				if u32("IsWindowVisible", p.j.hwnd) != 0 {
					p.escondida = false
				} else if !aberta {
					u32("DestroyWindow", p.j.hwnd)
				}
			}
		}
		if !p.escondida {
			p.j.redesenhar()
		}
	}
	p.j.tecla = func(vk uintptr) bool {
		if vk == vkEsc && p.saindo {
			p.saindo = false
			return true
		}
		return false
	}
	p.j.rolar = func(n float64) { p.rolagem = max(0, p.rolagem+int(n)) }
	if nv == nil {
		if err := p.abrirNestePC(); err != nil {
			return err
		}
	}
	if err := p.j.abrir("Concordo"); err != nil {
		return err
	}
	u32("SetTimer", p.j.hwnd, timerAnimar, 200, 0)
	if nv != nil {
		p.usarNuvem(nv, false)
	} else {
		p.s.AoMudar(func() {
			// Chega com a sala travada: só agenda, sem perguntar nada a ela aqui.
			p.j.noJanela(func() {
				if p.nv == nil {
					p.gente = p.s.Presentes()
				}
			})
		})
		if exe := acharCloudflared(p.pasta); exe != "" {
			p.ligarTunel(exe)
		}
	}
	p.j.rodar()
	acordado(false)
	if p.desligarLocal != nil {
		p.desligarLocal()
	}
	log.Print("fechada")
	return nil
}

// abrirNestePC liga a sala dentro deste programa.
func (p *programa) abrirNestePC() (err error) {
	if p.s, err = sala.Abrir(p.pasta); err != nil {
		return err
	}
	if p.aj.Endereco != "" {
		p.s.EnderecoFixo()
	}
	// Só este PC alcança a porta; de fora, todo mundo passa pelo túnel.
	porta := p.aj.Porta
	if porta == 0 {
		porta = 8777
	}
	ouvir, err := net.Listen("tcp", fmt.Sprintf("127.0.0.1:%d", porta))
	if err != nil {
		if ouvir, err = net.Listen("tcp", "127.0.0.1:0"); err != nil {
			return err
		}
	}
	porta = ouvir.Addr().(*net.TCPAddr).Port
	p.local, p.alvo = fmt.Sprintf("http://localhost:%d", porta), fmt.Sprintf("http://127.0.0.1:%d", porta)
	srv := &http.Server{Handler: p.s.Servidor(paginas()), ReadHeaderTimeout: 10 * time.Second}
	go func() { log.Print("servidor: ", srv.Serve(ouvir)) }()

	ctx, parar := context.WithCancel(context.Background())
	p.ctxLocal = ctx
	avisado := make(chan struct{})
	go func() { defer close(avisado); divulgar(ctx, p.s, p.aj.Quadro) }()
	p.desligarLocal = sync.OnceFunc(func() {
		parar()
		srv.Close()
		select { // dá um instante para avisar os amigos que a sala fechou
		case <-avisado:
		case <-time.After(3 * time.Second):
		}
	})
	return nil
}

// acordado impede o PC de dormir com a sala no ar (a tela pode apagar).
func acordado(sim bool) {
	v := uintptr(0x80000000) // ES_CONTINUOUS
	if sim {
		v |= 1 // ES_SYSTEM_REQUIRED
	}
	kernel.NewProc("SetThreadExecutionState").Call(v)
}

func (p *programa) mudar(s situacao) {
	if s.detalhe != "" {
		p.s.Registrar("túnel caiu: " + s.detalhe)
	}
	if s.fase == fNoAr {
		p.s.Registrar("túnel no ar")
	}
	p.s.PorEndereco(s.endereco)
	p.j.noJanela(func() { p.sit = s })
}

func (p *programa) ligarTunel(exe string) {
	acordado(true)
	p.sit = situacao{fase: fAbrindo}
	t := &tunel{exe: exe, alvo: p.alvo, pasta: p.pasta, token: p.aj.Token, fixo: p.aj.Endereco, preparar: prenderFilho, avisar: p.mudar}
	go t.manter(p.ctxLocal)
}

func (p *programa) baixar() {
	p.sit = situacao{fase: fBaixando}
	go func() {
		exe, err := baixarCloudflared(p.pasta, func(f float64) {
			p.j.noJanela(func() { p.sit = situacao{fase: fBaixando, parte: f} })
		})
		p.j.noJanela(func() {
			if err != nil {
				log.Print("baixando o túnel: ", err)
				p.sit = situacao{fase: fSemPrograma, texto: "Não deu para baixar: " + err.Error() + "."}
				return
			}
			p.ligarTunel(exe)
		})
	}()
}

func (p *programa) entrar() {
	onde, chave := p.local, ""
	if p.nv != nil {
		onde, chave = p.nv.Endereco, p.nv.Chave
	} else {
		chave = p.s.Chave()
	}
	if err := abrirSala(onde+"/#chave="+chave, p.grupoAtual().ID); err != nil {
		log.Print("abrindo a sala: ", err)
	} else {
		p.entrou = time.Now()
	}
	p.verAgora()
}

// salaAberta vale também enquanto o Edge ainda está carregando a sala.
func (p *programa) salaAberta() bool {
	aberta, _ := p.vigia.olhar()
	if aberta {
		p.entrou = time.Time{}
	}
	return aberta || time.Since(p.entrou) < 30*time.Second
}

func (p *programa) fechar() bool {
	if p.nv == nil && len(p.gente) > 0 && !p.saindo {
		p.saindo = true
		return false
	}
	// Com a sala na nuvem, quem fecha o programa ainda precisa dele para a transparência.
	if p.nv != nil && !p.escondida && p.salaAberta() {
		p.escondida = true
		u32("ShowWindow", p.j.hwnd, 0)
		return false
	}
	return true
}

// ---- Desenho ----

func (p *programa) desenhar(t *tela) {
	const mg = 28.0
	k, larg := t.tema, t.j.larg-2*mg
	grupo := p.est.Grupo
	if p.nv == nil {
		grupo = p.s.Grupo()
	}
	if grupo == "" {
		grupo = "Concordo"
	}
	t.texto(ret{mg, 18, larg, 38}, grupo, fTitulo, k.texto, dtLeft)
	rodape := "Criado por " + autor + ", versão " + versao
	t.texto(ret{mg, t.j.alt - 34, larg, 20}, rodape, fPequena, k.suave, dtLeft)

	if p.assistente {
		p.desenharAssistente(t, mg, 66, larg)
		return
	}
	if p.nv == nil && p.sit.fase == fSemPrograma {
		p.escolherLugar(t, mg, 70, larg)
		return
	}

	estado, c := "Abrindo o caminho até a internet...", k.atencao
	switch {
	case p.nv != nil && p.nova:
		estado = "Ativando o endereço novo (pode levar alguns minutos)"
	case p.nv != nil && p.erroVer:
		estado, c = "A sala não respondeu. Tentando de novo...", k.perigo
	case p.nv != nil && p.vistoEm.IsZero():
		estado = "Vendo como está a sala..."
	case p.nv != nil:
		estado, c = "No ar 24 horas, na nuvem", k.ok
	case p.sit.fase == fBaixando:
		estado = "Baixando o túnel..."
	case p.sit.fase == fNoAr:
		estado, c = "No ar", k.ok
	case p.sit.fase == fErro:
		estado, c = p.sit.texto, k.perigo
	}
	t.caixa(ret{mg + 1, 67, 9, 9}, 4.5, c)
	t.texto(ret{mg + 18, 60, larg - 18, 22}, estado, fSecao, c, dtLeft)

	y := 96.0
	if p.nv == nil && p.sit.fase == fBaixando {
		p.baixandoTunel(t, mg, y, larg)
		return
	}
	pronta := p.nv == nil || !p.vistoEm.IsZero()
	se := func(sim bool, f func()) func() {
		if sim {
			return f
		}
		return nil
	}
	t.botao("entrar", ret{mg, y, larg, 46}, "Entrar na sala", true, k.marca, se(pronta, p.entrar))
	y += 58
	meio := (larg - 12) / 2
	nome := "Programa dos amigos"
	if p.fazendo {
		nome = "Criando..."
	}
	t.botao("programa", ret{mg, y, meio, 40}, nome, false, 0, se(pronta && !p.fazendo, p.fazerProgramaDosAmigos))
	switch {
	case p.nv == nil:
		t.botao("levar", ret{mg + meio + 12, y, meio, 40}, "Levar para a nuvem", false, 0, func() { p.assistente = true })
	case !p.vistoEm.IsZero() && p.est.Versao != versao:
		t.botao("atualizar", ret{mg + meio + 12, y, meio, 40}, "Atualizar a sala", false, 0, func() { p.assistente = true })
	default:
		t.botao("painel", ret{mg + meio + 12, y, meio, 40}, "Painel da Cloudflare", false, 0, func() { abrirSite("https://dash.cloudflare.com/?to=/:account/workers-and-pages") })
	}
	y += 50
	dica, cd := "Mande o programa uma vez só: seus amigos abrem e entram, sem link nem código.", k.suave
	if p.erroProg != "" {
		dica, cd = p.erroProg, k.perigo
	} else if p.progPronto != "" {
		dica, cd = "Pronto: mande o arquivo \""+filepath.Base(p.progPronto)+"\" para eles. Quem tiver o programa entra.", k.ok
	}
	y += t.paragrafo(mg, y, larg, dica, fPequena, cd) + 14
	y = p.mostrarLink(t, mg, y, larg)

	fim := t.j.alt - 64
	titulo := "Ninguém na sala agora"
	if n := len(p.gente); n == 1 {
		titulo = "1 pessoa na sala"
	} else if n > 1 {
		titulo = fmt.Sprintf("%d pessoas na sala", n)
	}
	t.texto(ret{mg, y, larg, 22}, titulo, fSecao, k.texto, dtLeft)
	y += 28
	cabem := max(0, int((fim-y)/26))
	p.rolagem = max(0, min(p.rolagem, len(p.gente)-cabem))
	for i, n := range p.gente[min(p.rolagem, len(p.gente)):] {
		if i >= cabem {
			break
		}
		t.caixa(ret{mg + 2, y + 8, 7, 7}, 3.5, k.ok)
		t.texto(ret{mg + 20, y, larg - 20, 24}, n, fNormal, k.texto, dtLeft)
		y += 26
	}

	aviso := "A sala fica no ar enquanto esta janela estiver aberta."
	if p.nv != nil {
		aviso = "Pode fechar esta janela: a sala continua no ar."
	}
	t.texto(ret{mg, t.j.alt - 54, larg, 20}, aviso, fPequena, k.suave, dtLeft)
	if p.saindo {
		p.avisoSair(t)
	}
}

func (p *programa) baixandoTunel(t *tela, x, y, larg float64) {
	k := t.tema
	y += t.paragrafo(x, y, larg, "É só na primeira vez. O programa vem do endereço oficial da Cloudflare no GitHub.", fNormal, k.suave) + 14
	t.caixa(ret{x, y, larg, 8}, 4, mistura(k.fundo, k.borda, .9))
	if f := p.sit.parte; f > 0 {
		t.caixa(ret{x, y, max(8, larg*f), 8}, 4, k.marca)
	}
}

func (p *programa) mostrarLink(t *tela, x, y, larg float64) float64 {
	k := t.tema
	var livre bool
	link, endereco, convite := "Aparece aqui em alguns segundos", "", ""
	if p.nv != nil {
		livre, convite, endereco = p.est.Livre, p.est.Convite, p.nv.Endereco
		if p.vistoEm.IsZero() {
			endereco = ""
		}
	} else {
		livre, convite = p.s.Livre(), p.s.Convite()
		if p.sit.fase == fNoAr {
			endereco = p.sit.endereco
		}
	}
	var acao func()
	if endereco != "" {
		link = semHTTPS(endereco)
		acao = func() {
			l := endereco
			if !livre {
				l += "/#convite=" + convite
			}
			if copiarTexto(t.j.hwnd, l) {
				p.copiado = time.Now()
			}
		}
	}
	nome := "Copiar link"
	if time.Since(p.copiado) < 2500*time.Millisecond {
		nome = "Copiado"
	}
	t.caixa(ret{x, y, larg, 130}, 10, k.cartao)
	t.borda(ret{x, y, larg, 130}, 10, 1, k.borda)
	t.texto(ret{x + 18, y + 12, larg - 170, 22}, "Link para celular e navegador", fSecao, k.texto, dtLeft)
	t.texto(ret{x + 18, y + 35, larg - 170, 22}, link, fNormal, k.suave, dtLeft)
	t.botao("copiar", ret{x + larg - 138, y + 17, 120, 38}, nome, false, 0, acao)
	dica := "Este link muda cada vez que você abre o Concordo."
	if p.nv != nil || p.aj.Endereco != "" {
		dica = "Este endereço não muda."
	}
	if !livre {
		dica += " Leva o convite junto."
	}
	t.texto(ret{x + 18, y + 62, larg - 36, 20}, dica, fPequena, k.suave, dtLeft)
	mudar := func() { p.s.MudarLivre(!livre) }
	if p.nv != nil {
		mudar = nil
		if endereco != "" {
			mudar = func() { p.livreNaNuvem(!livre) }
		}
	}
	t.opcao("livre", x+18, y+92, "Entrar só com o endereço, sem convite", livre, mudar)
	return y + 146
}

func (p *programa) avisoSair(t *tela) {
	t.bloquear()
	t.caixaAlfa(ret{0, 0, t.j.larg + 1, t.j.alt + 1}, 0, 0, 150)
	r := ret{(t.j.larg - 400) / 2, (t.j.alt - 176) / 2, 400, 176}
	t.caixa(r, 10, t.tema.cartao)
	t.borda(r, 10, 1, t.tema.borda)
	t.texto(ret{r.x + 24, r.y + 18, 352, 28}, "Fechar a sala?", fonte{18, 600}, t.tema.texto, dtLeft)
	t.paragrafo(r.x+24, r.y+54, 352, "Ainda tem gente dentro. A sala sai do ar para todo mundo.", fNormal, t.tema.texto)
	t.botao("nao", ret{r.x + 400 - 24 - 130 - 10 - 120, r.y + 118, 120, 38}, "Continuar", false, 0, func() { p.saindo = false })
	t.botao("sim", ret{r.x + 400 - 24 - 130, r.y + 118, 130, 38}, "Fechar sala", true, t.tema.perigo, func() { u32("PostMessageW", t.j.hwnd, wmClose, 0, 0) })
}
