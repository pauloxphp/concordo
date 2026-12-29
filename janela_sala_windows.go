package main

import (
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// A janela da sala é do Edge. A página manda recados para cá pelo título, em
// caracteres que não aparecem (veja web/janela.js), e este programa cumpre: deixa a
// janela transparente ou por cima do jogo, e sabe quando ela fechou.
const (
	marcaSala    = '\u2062'
	marcaTransp  = '\u2063'
	marcaPorCima = '\u2064'
)

type vigiaSala struct {
	hwnd     uintptr
	ultimo   string // recado já cumprido
	desde    time.Time
	apareceu bool
}

// lerRecado separa o que a página pediu no título.
func lerRecado(titulo string) (sala bool, transparencia int, porCima bool) {
	return strings.ContainsRune(titulo, marcaSala), min(7, strings.Count(titulo, string(marcaTransp))), strings.ContainsRune(titulo, marcaPorCima)
}

func tituloDe(h uintptr) string {
	b := make([]uint16, 512)
	u32("GetWindowTextW", h, uintptr(unsafe.Pointer(&b[0])), uintptr(len(b)))
	return windows.UTF16ToString(b)
}

var acharMarcada = syscall.NewCallback(func(h, para uintptr) uintptr {
	if u32("IsWindowVisible", h) != 0 && strings.ContainsRune(tituloDe(h), marcaSala) {
		*(*uintptr)(*(*unsafe.Pointer)(unsafe.Pointer(&para))) = h
		return 0
	}
	return 1
})

func janelaDaSala() (h uintptr) {
	u32("EnumWindows", acharMarcada, uintptr(unsafe.Pointer(&h)))
	return h
}

// olhar roda no relógio da janela do programa. Devolve se a sala está aberta e há
// quanto tempo sumiu, se já esteve.
func (v *vigiaSala) olhar() (aberta bool, sumiu time.Duration) {
	if v.hwnd == 0 || u32("IsWindow", v.hwnd) == 0 {
		v.hwnd, v.ultimo = janelaDaSala(), ""
	}
	if v.hwnd == 0 {
		if !v.apareceu {
			return false, 0
		}
		return false, time.Since(v.desde)
	}
	v.apareceu, v.desde = true, time.Now()
	t := tituloDe(v.hwnd)
	sala, transp, porCima := lerRecado(t)
	if !sala { // a página ainda está carregando ou é outra janela
		return true, 0
	}
	recado := string(rune('0'+transp)) + map[bool]string{true: "c"}[porCima]
	if recado != v.ultimo {
		aplicarNaSala(v.hwnd, transp, porCima)
		v.ultimo = recado
	}
	return true, 0
}

func aplicarNaSala(h uintptr, transp int, porCima bool) {
	const (
		estiloExt, emCamadas = ^uintptr(19), 0x80000 // GWL_EXSTYLE (-20), WS_EX_LAYERED
		semMover             = 0x1 | 0x2 | 0x10      // tamanho, posição e foco ficam como estão
	)
	e := u32("GetWindowLongPtrW", h, estiloExt)
	if transp > 0 {
		u32("SetWindowLongPtrW", h, estiloExt, e|emCamadas)
		u32("SetLayeredWindowAttributes", h, 0, uintptr(255-transp*255/10), 2) // LWA_ALPHA
	} else if e&emCamadas != 0 {
		u32("SetLayeredWindowAttributes", h, 0, 255, 2)
		u32("SetWindowLongPtrW", h, estiloExt, e&^emCamadas)
	}
	depois := ^uintptr(1) // HWND_NOTOPMOST (-2)
	if porCima {
		depois = ^uintptr(0) // HWND_TOPMOST (-1)
	}
	u32("SetWindowPos", h, depois, 0, 0, 0, 0, semMover)
}

// fecharSala fecha a janela que está mostrando uma sala que acabou de mudar de lugar.
func fecharSala() {
	if h := janelaDaSala(); h != 0 {
		u32("PostMessageW", h, wmClose, 0, 0)
	}
}

// trazerSala mostra a janela que já está aberta, em vez de abrir outra. Duas janelas
// da mesma pessoa brigariam pela voz.
func trazerSala() bool {
	h := janelaDaSala()
	if h == 0 {
		return false
	}
	if u32("IsIconic", h) != 0 {
		u32("ShowWindow", h, 9)
	}
	u32("SetForegroundWindow", h)
	return true
}
