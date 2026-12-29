package main

import (
	"archive/zip"
	"context"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"

	"concordo/amigos"

	"golang.org/x/sys/windows"
)

// ---- Criar o programa dos amigos ----

const leiaAmigos = "\ufeffCONCORDO: %s\r\n\r\n" +
	"1. Extraia este zip (botão direito, Extrair tudo).\r\n" +
	"2. Abra o Concordo.exe. O Windows pode avisar que não conhece o programa: clique em Mais informações e em Executar assim mesmo.\r\n" +
	"3. Crie sua conta, com nome e senha, só na primeira vez. Depois é só abrir que você já entra nela.\r\n" +
	"4. Quando o programa pedir, permita o microfone.\r\n\r\n" +
	"Quem tiver este programa entra na sala. Não passe para quem não é do grupo.\r\n"

// eu lê o próprio programa.
func eu() (dados []byte, pasta string, err error) {
	exe, err := os.Executable()
	if err != nil {
		return nil, "", err
	}
	dados, err = os.ReadFile(exe)
	return dados, filepath.Dir(exe), err
}

// meuGrupo diz se este é um programa de amigo, e de qual grupo.
func meuGrupo() (amigos.Grupo, bool) {
	exe, err := os.Executable()
	if err != nil {
		return amigos.Grupo{}, false
	}
	f, err := os.Open(exe)
	if err != nil {
		return amigos.Grupo{}, false
	}
	defer f.Close()
	i, err := f.Stat()
	if err != nil {
		return amigos.Grupo{}, false
	}
	return amigos.Ler(f, i.Size())
}

// criarProgramaDosAmigos grava o zip e devolve onde ficou.
func criarProgramaDosAmigos(g amigos.Grupo, reserva string) (string, error) {
	prog, pasta, err := eu()
	if err != nil {
		return "", err
	}
	if prog, err = amigos.Juntar(prog, g); err != nil {
		return "", err
	}
	var ultimo error
	for _, d := range []string{pasta, reserva} {
		destino := filepath.Join(d, "Concordo dos amigos.zip")
		if ultimo = gravarZip(destino, map[string][]byte{"Concordo.exe": prog, "LEIA-ME.txt": fmt.Appendf(nil, leiaAmigos, g.Nome)}); ultimo == nil {
			return destino, nil
		}
	}
	return "", ultimo
}

func gravarZip(destino string, arquivos map[string][]byte) error {
	f, err := os.Create(destino)
	if err != nil {
		return err
	}
	z := zip.NewWriter(f)
	for _, n := range []string{"Concordo.exe", "LEIA-ME.txt"} {
		w, err := z.CreateHeader(&zip.FileHeader{Name: n, Method: zip.Deflate, Modified: time.Now()})
		if err == nil {
			_, err = w.Write(arquivos[n])
		}
		if err != nil {
			f.Close()
			os.Remove(destino)
			return err
		}
	}
	return errors.Join(z.Close(), f.Close())
}

// mostrarArquivo abre a pasta com o arquivo selecionado.
func mostrarArquivo(caminho string) {
	c := exec.Command("explorer.exe")
	c.SysProcAttr = &syscall.SysProcAttr{CmdLine: `explorer.exe /select,"` + caminho + `"`}
	if err := c.Start(); err != nil {
		log.Print("abrindo a pasta: ", err)
	}
}

// ---- O programa do amigo ----

type fasePrograma int

const (
	pProcurando fasePrograma = iota
	pFechada
	pSemRede
	pAberta
)

type programaAmigo struct {
	j         *janela
	g         amigos.Grupo
	ponte     *amigos.Ponte
	local     string
	fase      fasePrograma
	desde     time.Time // de quando a janela da sala foi aberta
	vigia     vigiaSala
	escondida bool
}

func modoAmigo(g amigos.Grupo) error {
	if resenhaAberta("-" + g.ID) {
		return errors.New("a Resenha, versão antiga, ainda está aberta. Feche a janela dela, espere 10 segundos e abra o Concordo de novo")
	}
	nomeClasse = "Concordo-" + g.ID
	if jaAberto() {
		return nil
	}
	larguraMin, alturaMin = 440, 260
	if d := os.Getenv("LocalAppData"); d != "" {
		d = pastaDoPrograma(d)
		os.MkdirAll(d, 0o700)
		anotarEm(filepath.Join(d, "concordo-"+g.ID+".log"))
	}
	log.Printf("Concordo %s (programa dos amigos), criado por %s", versao, autor)
	p := &programaAmigo{j: &janela{}, g: g}
	if g.Endereco == "" {
		ouvir, porta, err := g.Escutar()
		if err != nil {
			return err
		}
		p.local = fmt.Sprintf("http://localhost:%d", porta)
		p.ponte = amigos.NovaPonte(g, p.local)
		go func() {
			log.Print("ponte: ", (&http.Server{Handler: p.ponte, ReadHeaderTimeout: 10 * time.Second}).Serve(ouvir))
		}()
	} else {
		p.ponte = amigos.NovaPonte(g, "")
	}
	p.j.desenhar, p.j.fechar, p.j.tick = p.desenhar, p.fechar, p.conferir
	if err := p.j.abrir("Concordo"); err != nil {
		return err
	}
	u32("SetTimer", p.j.hwnd, timerAnimar, 500, 0)
	go p.procurar()
	p.j.rodar()
	log.Print("fechado")
	return nil
}

func (p *programaAmigo) procurar() {
	for {
		ctx, fim := context.WithTimeout(context.Background(), 30*time.Second)
		_, err := p.ponte.Achar(ctx)
		fim()
		if err == nil {
			break
		}
		log.Print("procurando a sala: ", err)
		fase := pSemRede
		if errors.Is(err, amigos.ErrFechada) {
			fase = pFechada
		}
		p.j.noJanela(func() { p.fase = fase })
		time.Sleep(20 * time.Second)
	}
	p.j.noJanela(p.entrar)
}

func (p *programaAmigo) entrar() {
	alvo := p.g.Endereco + "/#passe=" + p.g.Segredo
	if p.g.Endereco == "" {
		alvo = p.local + "/#passe=" + p.g.Segredo + "&app=1"
	}
	if err := abrirSala(alvo, p.g.ID); err != nil {
		log.Print("abrindo a sala: ", err)
		return
	}
	p.fase, p.desde, p.vigia, p.escondida = pAberta, time.Now(), vigiaSala{}, false
}

// fechar só some com a janela quando a sala já foi aberta: ela passa por este programa.
func (p *programaAmigo) fechar() bool {
	if p.fase != pAberta || u32("IsWindowVisible", p.j.hwnd) == 0 {
		return true
	}
	u32("ShowWindow", p.j.hwnd, 0)
	return false
}

// conferir roda duas vezes por segundo. O programa fica escondido enquanto a janela da
// sala existe, cuidando da transparência e da ponte, e fecha junto com ela.
func (p *programaAmigo) conferir() {
	if p.fase != pAberta {
		return
	}
	aberta, sumiu := p.vigia.olhar()
	if p.ponte != nil && p.local != "" {
		// A página também avisa pela ponte; vale o sinal de quem ainda a vê aberta.
		if abriu, fechada := p.ponte.Pagina(); abriu && fechada == 0 {
			aberta, sumiu = true, 0
		} else if abriu && !p.vigia.apareceu {
			sumiu = fechada
		}
	}
	visivel := u32("IsWindowVisible", p.j.hwnd) != 0
	switch {
	case p.escondida && visivel && !aberta: // abriram o programa de novo logo depois de fechar a sala
		p.entrar()
	case sumiu > 8*time.Second && time.Since(p.desde) > 30*time.Second:
		u32("DestroyWindow", p.j.hwnd)
	case aberta && time.Since(p.desde) > 2*time.Second && (visivel || !p.escondida):
		u32("ShowWindow", p.j.hwnd, 0)
		p.escondida = true
	case !aberta && !p.vigia.apareceu && (p.local == "" || !visivel) && time.Since(p.desde) > 90*time.Second:
		u32("DestroyWindow", p.j.hwnd) // a janela não veio, ou é a do navegador comum, que não avisa quando fecha
	}
}

func (p *programaAmigo) desenhar(t *tela) {
	const mg = 28.0
	k, larg := t.tema, t.j.larg-2*mg
	t.texto(ret{mg, 22, larg, 38}, p.g.Nome, fTitulo, k.texto, dtLeft)
	titulo, c, texto := "Procurando a sala...", k.atencao, ""
	switch p.fase {
	case pFechada:
		titulo, texto = "A sala está fechada agora", "Pode deixar esta janela aberta: a sala abre sozinha aqui quando voltar ao ar."
	case pSemRede:
		titulo, c, texto = "Sem conexão", k.perigo, "Não deu para procurar a sala. Confira sua internet; o programa continua tentando."
	case pAberta:
		titulo, c, texto = "A sala está aberta", k.ok, "Ela aparece em outra janela em alguns segundos."
	}
	t.caixa(ret{mg + 1, 75, 9, 9}, 4.5, c)
	t.texto(ret{mg + 18, 68, larg - 18, 22}, titulo, fSecao, c, dtLeft)
	if texto != "" {
		t.paragrafo(mg, 100, larg, texto, fNormal, k.texto)
	}
	if p.fase == pAberta {
		t.botao("abrir", ret{mg, 146, 190, 40}, "Abrir a janela de novo", false, 0, p.entrar)
	}
	t.texto(ret{mg, t.j.alt - 34, larg, 20}, "Criado por "+autor+", versão "+versao, fPequena, k.suave, dtLeft)
}

// resenhaAberta diz se a versão antiga do programa está rodando. As duas juntas usariam
// a mesma sala e atrapalhariam uma à outra.
func resenhaAberta(qual string) bool {
	m, err := windows.CreateMutex(nil, false, windows.StringToUTF16Ptr(`Local\Resenha`+qual))
	if m != 0 {
		windows.CloseHandle(m)
	}
	return err == windows.ERROR_ALREADY_EXISTS
}

// jaAberto traz para a frente a janela que já existe, em vez de abrir outra.
func jaAberto() bool {
	for range 40 { // sem janela, o outro está abrindo ou acabando de fechar
		m, err := windows.CreateMutex(nil, false, windows.StringToUTF16Ptr(`Local\`+nomeClasse))
		if err != windows.ERROR_ALREADY_EXISTS {
			return false
		}
		windows.CloseHandle(m)
		if nomeClasse != "Concordo" && trazerSala() { // o dono quer o programa; o amigo, a sala
			return true
		}
		if h := u32("FindWindowW", uintptr(w16(nomeClasse)), 0); h != 0 {
			u32("ShowWindow", h, 9)
			u32("SetForegroundWindow", h)
			return true
		}
		time.Sleep(250 * time.Millisecond)
	}
	return true
}

func semHTTPS(e string) string { return strings.TrimPrefix(e, "https://") }
