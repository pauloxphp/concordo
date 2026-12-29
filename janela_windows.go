//go:build windows

package main

import (
	"math"
	"sync"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/registry"
)

// Este arquivo é o mínimo de Win32 para uma janela desenhada por nós: formas com
// GDI+, texto com GDI e zonas clicáveis. As medidas são em pixels a 100% de zoom.

var (
	user32  = windows.NewLazySystemDLL("user32.dll")
	gdi32   = windows.NewLazySystemDLL("gdi32.dll")
	gdiplus = windows.NewLazySystemDLL("gdiplus.dll")
	dwmapi  = windows.NewLazySystemDLL("dwmapi.dll")
	kernel  = windows.NewLazySystemDLL("kernel32.dll")
)

var funcoes sync.Map // nome -> *windows.LazyProc, para não procurar a cada desenho

func chamar(d *windows.LazyDLL, n string, a []uintptr) uintptr {
	p, ok := funcoes.Load(n)
	if !ok {
		p, _ = funcoes.LoadOrStore(n, d.NewProc(n))
	}
	r, _, _ := p.(*windows.LazyProc).Call(a...)
	return r
}

// O Windows escreve nestes endereços e chama este programa de volta no meio; sem a marca
// abaixo, o Go poderia mudar a pilha de lugar e o Windows escreveria no lugar errado.
//
//go:uintptrescapes
func u32(n string, a ...uintptr) uintptr { return chamar(user32, n, a) }

//go:uintptrescapes
func g32(n string, a ...uintptr) uintptr { return chamar(gdi32, n, a) }

//go:uintptrescapes
func gp(n string, a ...uintptr) uintptr { return chamar(gdiplus, n, a) }

func fl(v float64) uintptr        { return uintptr(math.Float32bits(float32(v))) }
func w16(s string) unsafe.Pointer { return unsafe.Pointer(windows.StringToUTF16Ptr(s)) }

const (
	wmDestroy, wmSize, wmPaint, wmClose, wmErase  = 0x02, 0x05, 0x0F, 0x10, 0x14
	wmFimSessao                                   = 0x11
	wmSettingChange, wmSetCursor, wmMinMax        = 0x1A, 0x20, 0x24
	wmKeyDown, wmTimer                            = 0x100, 0x113
	wmMouseMove, wmLDown, wmLUp, wmWheel, wmLeave = 0x200, 0x201, 0x202, 0x20A, 0x2A3
	wmDpiChanged, wmFila                          = 0x2E0, 0x8001
	dtLeft, dtCenter, dtVCenter, dtWrap           = 0, 1, 4, 0x10
	dtSingle, dtCalc, dtNoPrefix, dtEllipsis      = 0x20, 0x400, 0x800, 0x8000
	vkTab, vkEnter, vkShift, vkEsc, vkSpace       = 9, 13, 16, 27, 32
	cursorSeta, cursorMao                         = 32512, 32649
	timerAnimar                                   = 1
)

var larguraMin, alturaMin = 520.0, 610.0

type (
	cor   uint32 // 0xRRGGBB
	ret   struct{ x, y, l, a float64 }
	fonte struct {
		tam  float64
		peso int
	}
	rectW  struct{ e, t, d, b int32 }
	pontoW struct{ x, y int32 }
	msgW   struct {
		hwnd    uintptr
		msg     uint32
		w, l    uintptr
		tempo   uint32
		p       pontoW
		privado uint32
	}
	classeW struct {
		tam, estilo                uint32
		proc                       uintptr
		extra, extraJan            int32
		inst, icone, cursor, fundo uintptr
		menu, nome                 *uint16
		iconePeq                   uintptr
	}
	pintura struct {
		hdc           uintptr
		apagar        int32
		r             rectW
		rest, incluir int32
		reserva       [32]byte
	}
	minMax struct{ reserva, maxTam, maxPos, minTrack, maxTrack pontoW }
)

func (r ret) contem(x, y float64) bool { return x >= r.x && x < r.x+r.l && y >= r.y && y < r.y+r.a }
func (r ret) dentro(m float64) ret     { return ret{r.x + m, r.y + m, r.l - 2*m, r.a - 2*m} }

// mistura devolve a cor p% do caminho entre a e b.
func mistura(a, b cor, p float64) cor {
	f := func(s uint) cor {
		x, y := float64(a>>s&255), float64(b>>s&255)
		return cor(x+(y-x)*p+.5) << s
	}
	return f(16) | f(8) | f(0)
}

type tema struct {
	escuro                             bool
	fundo, cartao, borda, texto, suave cor
	marca, ok, atencao, perigo         cor
	sobre                              cor // texto em cima de cor forte
}

func lerTema() tema {
	claro := uint64(1)
	if k, err := registry.OpenKey(registry.CURRENT_USER, `Software\Microsoft\Windows\CurrentVersion\Themes\Personalize`, registry.QUERY_VALUE); err == nil {
		if v, _, err := k.GetIntegerValue("AppsUseLightTheme"); err == nil {
			claro = v
		}
		k.Close()
	}
	if claro == 0 {
		return tema{true, 0x0D1A19, 0x1B302E, 0x27413E, 0xE8F1EE, 0x94ACA6,
			0xFF8066, 0x8BE28B, 0xF2B84B, 0xFF6B6B, 0x2B0D06}
	}
	return tema{false, 0xF4F8F6, 0xFFFFFF, 0xCBD9D5, 0x11201E, 0x526963,
		0xC43D1F, 0x1C9447, 0x946200, 0xC62F2F, 0xFFFFFF}
}

// zona é uma parte clicável, recriada a cada desenho.
type zona struct {
	id   string
	r    ret
	acao func()
}

type janela struct {
	hwnd           uintptr
	escala         float64
	larg, alt      float64
	tema           tema
	zonas          []zona
	sobre, premido string
	foco           string
	mostrarFoco    bool // só depois de usar o teclado
	fontes         map[fonte]uintptr
	desenhar       func(*tela)
	tecla          func(vk uintptr) bool
	rolar          func(passos float64)
	fechar         func() bool
	tick           func()

	filaMu sync.Mutex
	fila   []func()
}

// noJanela agenda f para rodar na thread da janela. Pode vir de qualquer uma.
func (j *janela) noJanela(f func()) {
	j.filaMu.Lock()
	j.fila = append(j.fila, f)
	j.filaMu.Unlock()
	u32("PostMessageW", j.hwnd, wmFila, 0, 0)
}

func (j *janela) redesenhar() { u32("InvalidateRect", j.hwnd, 0, 0) }

func (j *janela) atualizarMedidas() {
	var r rectW
	u32("GetClientRect", j.hwnd, uintptr(unsafe.Pointer(&r)))
	j.escala = 1
	if user32.NewProc("GetDpiForWindow").Find() == nil {
		if d := u32("GetDpiForWindow", j.hwnd); d > 0 {
			j.escala = float64(d) / 96
		}
	}
	j.larg, j.alt = float64(r.d)/j.escala, float64(r.b)/j.escala
}

func (j *janela) aplicarTema() {
	j.tema = lerTema()
	if dwmapi.NewProc("DwmSetWindowAttribute").Find() == nil {
		v := int32(0)
		if j.tema.escuro {
			v = 1
		}
		dwmapi.NewProc("DwmSetWindowAttribute").Call(j.hwnd, 20, uintptr(unsafe.Pointer(&v)), 4) // barra de título escura
	}
}

func (j *janela) abrir(titulo string) error {
	entrada := struct {
		versao       uint32
		depurar      uintptr
		semBg, semCd int32
	}{versao: 1}
	var token uintptr
	gp("GdiplusStartup", uintptr(unsafe.Pointer(&token)), uintptr(unsafe.Pointer(&entrada)), 0)

	j.fontes = map[fonte]uintptr{}
	inst, _, _ := kernel.NewProc("GetModuleHandleW").Call(0)
	c := classeW{estilo: 0x3, proc: windows.NewCallback(j.mensagem), inst: inst,
		cursor: u32("LoadCursorW", 0, cursorSeta), nome: windows.StringToUTF16Ptr(nomeClasse)}
	c.icone = u32("LoadIconW", inst, 1)
	c.iconePeq = c.icone
	c.tam = uint32(unsafe.Sizeof(c))
	u32("RegisterClassExW", uintptr(unsafe.Pointer(&c)))

	const estilo = 0x00CF0000 // WS_OVERLAPPEDWINDOW
	usar := uintptr(0x80000000)
	h, _, err := user32.NewProc("CreateWindowExW").Call(0, uintptr(w16(nomeClasse)), uintptr(w16(titulo)), estilo,
		usar, usar, 900, 700, 0, 0, inst, 0)
	if h == 0 {
		return err
	}
	j.hwnd = h
	j.aplicarTema()
	j.atualizarMedidas()

	// Centraliza na área livre da tela, já no zoom certo.
	var area rectW
	u32("SystemParametersInfoW", 0x30, 0, uintptr(unsafe.Pointer(&area)), 0)
	l, a := j.tamanhoTotal(larguraMin+20, alturaMin+20)
	l, a = min(l, area.d-area.e), min(a, area.b-area.t)
	u32("SetWindowPos", h, 0, uintptr(area.e+(area.d-area.e-l)/2), uintptr(area.t+(area.b-area.t-a)/2), uintptr(l), uintptr(a), 0x4)
	u32("ShowWindow", h, 5)
	u32("SetForegroundWindow", h)
	return nil
}

// tamanhoTotal soma as bordas da janela a uma área útil.
func (j *janela) tamanhoTotal(l, a float64) (int32, int32) {
	r := rectW{0, 0, int32(l * j.escala), int32(a * j.escala)}
	if user32.NewProc("AdjustWindowRectExForDpi").Find() == nil {
		u32("AdjustWindowRectExForDpi", uintptr(unsafe.Pointer(&r)), 0x00CF0000, 0, 0, uintptr(j.escala*96))
	} else {
		u32("AdjustWindowRectEx", uintptr(unsafe.Pointer(&r)), 0x00CF0000, 0, 0)
	}
	return r.d - r.e, r.b - r.t
}

func (j *janela) rodar() {
	var m msgW
	for int32(u32("GetMessageW", uintptr(unsafe.Pointer(&m)), 0, 0, 0)) > 0 {
		u32("TranslateMessage", uintptr(unsafe.Pointer(&m)))
		u32("DispatchMessageW", uintptr(unsafe.Pointer(&m)))
	}
}

func (j *janela) acha(x, y float64) *zona {
	for i := len(j.zonas) - 1; i >= 0; i-- { // a última desenhada está por cima
		if j.zonas[i].r.contem(x, y) {
			return &j.zonas[i]
		}
	}
	return nil
}

func (j *janela) andarFoco(passo int) {
	var com []string
	for _, z := range j.zonas {
		if z.acao != nil {
			com = append(com, z.id)
		}
	}
	if len(com) == 0 {
		return
	}
	i := -1
	for k, id := range com {
		if id == j.foco {
			i = k
		}
	}
	if i < 0 && passo < 0 {
		i = 0
	}
	j.foco, j.mostrarFoco = com[(i+passo+len(com))%len(com)], true
}

func (j *janela) mensagem(h, msg, w, l uintptr) uintptr {
	pos := func() (float64, float64) {
		return float64(int16(l)) / j.escala, float64(int16(l>>16)) / j.escala
	}
	switch msg {
	case wmErase:
		return 1
	case wmPaint:
		j.pintar(h)
		return 0
	case wmSize:
		if j.hwnd != 0 {
			j.atualizarMedidas()
			j.redesenhar()
		}
		return 0
	case wmDpiChanged:
		r := (*rectW)(*(*unsafe.Pointer)(unsafe.Pointer(&l)))
		u32("SetWindowPos", h, 0, uintptr(r.e), uintptr(r.t), uintptr(r.d-r.e), uintptr(r.b-r.t), 0x14)
		j.atualizarMedidas()
		j.redesenhar()
		return 0
	case wmMinMax:
		if j.hwnd != 0 {
			m := (*minMax)(*(*unsafe.Pointer)(unsafe.Pointer(&l)))
			m.minTrack.x, m.minTrack.y = j.tamanhoTotal(larguraMin, min(alturaMin, 440))
		}
		return 0
	case wmSettingChange:
		if j.hwnd != 0 {
			j.aplicarTema()
			j.redesenhar()
		}
	case wmMouseMove:
		x, y := pos()
		id := ""
		if z := j.acha(x, y); z != nil && z.acao != nil {
			id = z.id
		}
		if id != j.sobre {
			j.sobre = id
			j.redesenhar()
		}
		ev := struct {
			tam, flags uint32
			h          uintptr
			t          uint32
		}{flags: 2, h: h}
		ev.tam = uint32(unsafe.Sizeof(ev))
		u32("TrackMouseEvent", uintptr(unsafe.Pointer(&ev)))
		return 0
	case wmLeave:
		j.sobre = ""
		j.redesenhar()
		return 0
	case wmSetCursor:
		if l&0xFFFF == 1 { // dentro da área útil
			c := uintptr(cursorSeta)
			if j.sobre != "" {
				c = cursorMao
			}
			u32("SetCursor", u32("LoadCursorW", 0, c))
			return 1
		}
	case wmLDown:
		x, y := pos()
		j.mostrarFoco, j.premido = false, ""
		if z := j.acha(x, y); z != nil && z.acao != nil {
			j.premido, j.foco = z.id, z.id
		}
		u32("SetCapture", h)
		j.redesenhar()
		return 0
	case wmLUp:
		x, y := pos()
		u32("ReleaseCapture")
		p := j.premido
		j.premido = ""
		if z := j.acha(x, y); z != nil && z.acao != nil && z.id == p {
			z.acao()
		}
		j.redesenhar()
		return 0
	case wmWheel:
		if j.rolar != nil {
			j.rolar(-float64(int16(w>>16)) / 120)
			j.redesenhar()
		}
		return 0
	case wmKeyDown:
		j.teclado(w)
		return 0
	case wmTimer:
		j.tick()
		return 0
	case wmFila:
		j.filaMu.Lock()
		fs := j.fila
		j.fila = nil
		j.filaMu.Unlock()
		for _, f := range fs {
			f()
		}
		j.redesenhar()
		return 0
	case wmClose:
		if j.fechar == nil || j.fechar() {
			u32("DestroyWindow", h)
		} else {
			j.redesenhar()
		}
		return 0
	case wmFimSessao: // o Windows vai desligar; tudo já está gravado
		return 1
	case wmDestroy:
		u32("PostQuitMessage", 0)
		return 0
	}
	return u32("DefWindowProcW", h, msg, w, l)
}

func (j *janela) teclado(vk uintptr) {
	defer j.redesenhar()
	if j.tecla != nil && j.tecla(vk) {
		return
	}
	switch vk {
	case vkTab:
		if u32("GetKeyState", vkShift)&0x8000 != 0 {
			j.andarFoco(-1)
		} else {
			j.andarFoco(1)
		}
	case vkEnter, vkSpace:
		if !j.mostrarFoco {
			return
		}
		for _, z := range j.zonas {
			if z.id == j.foco && z.acao != nil {
				z.acao()
				return
			}
		}
	}
}

func (j *janela) pintar(h uintptr) {
	var p pintura
	hdc := u32("BeginPaint", h, uintptr(unsafe.Pointer(&p)))
	defer u32("EndPaint", h, uintptr(unsafe.Pointer(&p)))
	l, a := uintptr(j.larg*j.escala+.5), uintptr(j.alt*j.escala+.5)
	if l == 0 || a == 0 || j.desenhar == nil {
		return
	}
	mem := g32("CreateCompatibleDC", hdc)
	bmp := g32("CreateCompatibleBitmap", hdc, l, a)
	velho := g32("SelectObject", mem, bmp)
	t := &tela{j: j, dc: mem, tema: j.tema}
	gp("GdipCreateFromHDC", mem, uintptr(unsafe.Pointer(&t.g)))
	gp("GdipSetSmoothingMode", t.g, 4)
	g32("SetBkMode", mem, 1)
	j.zonas = j.zonas[:0]
	t.caixa(ret{0, 0, j.larg + 1, j.alt + 1}, 0, t.tema.fundo)
	j.desenhar(t)
	gp("GdipDeleteGraphics", t.g)
	g32("BitBlt", hdc, 0, 0, l, a, mem, 0, 0, 0xCC0020)
	g32("SelectObject", mem, velho)
	g32("DeleteObject", bmp)
	g32("DeleteDC", mem)
}

// tela é o papel de um desenho.
type tela struct {
	j     *janela
	dc, g uintptr
	tema  tema
}

func (t *tela) caminho(r ret, raio float64) (p uintptr) {
	e := t.j.escala
	x, y, l, a, d := r.x*e, r.y*e, r.l*e, r.a*e, 2*raio*e
	d = min(d, l, a)
	gp("GdipCreatePath", 0, uintptr(unsafe.Pointer(&p)))
	arco := func(x, y, ini float64) { gp("GdipAddPathArc", p, fl(x), fl(y), fl(d), fl(d), fl(ini), fl(90)) }
	arco(x, y, 180)
	arco(x+l-d, y, 270)
	arco(x+l-d, y+a-d, 0)
	arco(x, y+a-d, 90)
	gp("GdipClosePathFigure", p)
	return
}

func (t *tela) pincel(c cor, alfa uint32) (b uintptr) {
	gp("GdipCreateSolidFill", uintptr(alfa<<24|uint32(c)), uintptr(unsafe.Pointer(&b)))
	return
}

func (t *tela) caixa(r ret, raio float64, c cor) { t.caixaAlfa(r, raio, c, 255) }

func (t *tela) caixaAlfa(r ret, raio float64, c cor, alfa uint32) {
	b, e := t.pincel(c, alfa), t.j.escala
	if raio == 0 {
		gp("GdipFillRectangle", t.g, b, fl(r.x*e), fl(r.y*e), fl(r.l*e), fl(r.a*e))
	} else {
		p := t.caminho(r, raio)
		gp("GdipFillPath", t.g, b, p)
		gp("GdipDeletePath", p)
	}
	gp("GdipDeleteBrush", b)
}

func (t *tela) caneta(c cor, grossura float64) (p uintptr) {
	gp("GdipCreatePen1", uintptr(0xFF000000|uint32(c)), fl(grossura*t.j.escala), 2, uintptr(unsafe.Pointer(&p)))
	gp("GdipSetPenStartCap", p, 2)
	gp("GdipSetPenEndCap", p, 2)
	return
}

func (t *tela) borda(r ret, raio, grossura float64, c cor) {
	p, k := t.caminho(r.dentro(grossura/2), raio), t.caneta(c, grossura)
	gp("GdipDrawPath", t.g, k, p)
	gp("GdipDeletePen", k)
	gp("GdipDeletePath", p)
}

func (t *tela) linhas(c cor, grossura float64, pts ...float64) {
	k, e := t.caneta(c, grossura), t.j.escala
	for i := 0; i+3 < len(pts); i += 2 {
		gp("GdipDrawLine", t.g, k, fl(pts[i]*e), fl(pts[i+1]*e), fl(pts[i+2]*e), fl(pts[i+3]*e))
	}
	gp("GdipDeletePen", k)
}

func (t *tela) usarFonte(f fonte) {
	chave := fonte{math.Round(f.tam * t.j.escala), f.peso}
	h, ok := t.j.fontes[chave]
	if !ok {
		nome := "Segoe UI"
		if f.peso == 600 {
			nome = "Segoe UI Semibold"
		}
		h = g32("CreateFontW", uintptr(-int32(chave.tam)), 0, 0, 0, uintptr(f.peso), 0, 0, 0, 1, 0, 0, 5, 0, uintptr(w16(nome)))
		t.j.fontes[chave] = h
	}
	g32("SelectObject", t.dc, h)
}

func (t *tela) escrever(r ret, s string, f fonte, c cor, modo uintptr) {
	gp("GdipFlush", t.g, 1)
	t.usarFonte(f)
	g32("SetTextColor", t.dc, uintptr(c&255<<16|c&0xFF00|c>>16))
	e := t.j.escala
	q := rectW{int32(math.Round(r.x * e)), int32(math.Round(r.y * e)), int32(math.Round((r.x + r.l) * e)), int32(math.Round((r.y + r.a) * e))}
	u32("DrawTextW", t.dc, uintptr(w16(s)), ^uintptr(0), uintptr(unsafe.Pointer(&q)), modo|dtNoPrefix)
}

// texto escreve uma linha, centrada na altura, com reticências se não couber.
func (t *tela) texto(r ret, s string, f fonte, c cor, alinhar uintptr) {
	t.escrever(r, s, f, c, alinhar|dtSingle|dtVCenter|dtEllipsis)
}

// paragrafo quebra linhas e devolve a altura usada.
func (t *tela) paragrafo(x, y, larg float64, s string, f fonte, c cor) float64 {
	_, a := t.medir(s, f, larg)
	t.escrever(ret{x, y, larg, a + 2}, s, f, c, dtWrap)
	return a
}

func (t *tela) medir(s string, f fonte, larg float64) (float64, float64) {
	t.usarFonte(f)
	modo := uintptr(dtCalc | dtNoPrefix | dtWrap)
	if larg == 0 {
		modo = dtCalc | dtNoPrefix | dtSingle
	}
	q := rectW{0, 0, int32(larg * t.j.escala), 0}
	u32("DrawTextW", t.dc, uintptr(w16(s)), ^uintptr(0), uintptr(unsafe.Pointer(&q)), modo)
	return float64(q.d)/t.j.escala + 1, float64(q.b) / t.j.escala
}

func (t *tela) clicavel(id string, r ret, acao func()) (sobre, premido bool) {
	t.j.zonas = append(t.j.zonas, zona{id, r, acao})
	if acao == nil {
		return false, false
	}
	if t.j.mostrarFoco && t.j.foco == id {
		t.borda(ret{r.x - 3, r.y - 3, r.l + 6, r.a + 6}, 9, 2, t.tema.texto)
	}
	return t.j.sobre == id, t.j.premido == id && t.j.sobre == id
}

// bloquear impede cliques no que já foi desenhado (usado sob os avisos).
func (t *tela) bloquear() { t.j.zonas = t.j.zonas[:0] }

// botao com acao nil fica apagado. Cheio é o botão principal, na cor dada.
func (t *tela) botao(id string, r ret, s string, cheio bool, c cor, acao func()) {
	sobre, premido := t.clicavel(id, r, acao)
	k := t.tema
	fundo, txt := k.cartao, k.texto
	if cheio {
		fundo, txt = c, k.sobre
	}
	switch {
	case acao == nil:
		fundo, txt = mistura(k.fundo, k.borda, .5), mistura(k.fundo, k.suave, .6)
	case premido:
		fundo = mistura(fundo, k.fundo, .25)
	case sobre && cheio:
		fundo = mistura(fundo, k.texto, .12)
	case sobre:
		fundo = mistura(fundo, k.texto, .08)
	}
	t.caixa(r, 6, fundo)
	if !cheio {
		t.borda(r, 6, 1, k.borda)
	}
	t.texto(r, s, fonte{14, 600}, txt, dtCenter)
}

func (t *tela) opcao(id string, x, y float64, s string, ligado bool, mudar func()) {
	l, _ := t.medir(s, fonte{14, 400}, 0)
	r := ret{x, y, 28 + l + 6, 26}
	sobre, _ := t.clicavel(id, r, mudar)
	q := ret{x + 1, y + 4, 18, 18}
	if ligado {
		t.caixa(q, 4, t.tema.marca)
		t.linhas(t.tema.sobre, 2, q.x+4.5, q.y+9.5, q.x+7.8, q.y+12.8, q.x+13.5, q.y+5.8)
	} else {
		c := t.tema.suave
		if sobre {
			c = t.tema.texto
		}
		t.borda(q, 4, 1.4, c)
	}
	t.texto(ret{x + 28, y, l + 6, 26}, s, fonte{14, 400}, t.tema.texto, dtLeft)
}

// copiarTexto põe s na área de transferência.
func copiarTexto(dono uintptr, s string) bool {
	u := windows.StringToUTF16(s)
	if u32("OpenClipboard", dono) == 0 {
		return false
	}
	defer u32("CloseClipboard")
	u32("EmptyClipboard")
	h, _, _ := kernel.NewProc("GlobalAlloc").Call(2, uintptr(len(u)*2)) // GMEM_MOVEABLE
	if h == 0 {
		return false
	}
	p, _, _ := kernel.NewProc("GlobalLock").Call(h)
	if p == 0 {
		return false
	}
	copy(unsafe.Slice((*uint16)(*(*unsafe.Pointer)(unsafe.Pointer(&p))), len(u)), u)
	kernel.NewProc("GlobalUnlock").Call(h)
	return u32("SetClipboardData", 13, h) != 0 // CF_UNICODETEXT; a memória passa a ser do Windows
}

// textoCopiado lê a área de transferência.
func textoCopiado(dono uintptr) string {
	if u32("OpenClipboard", dono) == 0 {
		return ""
	}
	defer u32("CloseClipboard")
	h := u32("GetClipboardData", 13)
	if h == 0 {
		return ""
	}
	p, _, _ := kernel.NewProc("GlobalLock").Call(h)
	if p == 0 {
		return ""
	}
	defer kernel.NewProc("GlobalUnlock").Call(h)
	return windows.UTF16PtrToString(*(**uint16)(unsafe.Pointer(&p)))
}
