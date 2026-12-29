// Programa de mentira para os testes no Wine. Faz papéis diferentes conforme o nome do arquivo:
// msedge.exe é a janela da sala, cloudflared.exe é o túnel, e com outro nome ele copia um texto
// ou manda uma mensagem do Windows para o Concordo.
package main

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strconv"
	"strings"
	"syscall"
	"time"
	"unsafe"
)

var user32, kernel32 = syscall.NewLazyDLL("user32.dll"), syscall.NewLazyDLL("kernel32.dll")

//go:uintptrescapes
func u(n string, a ...uintptr) uintptr { r, _, _ := user32.NewProc(n).Call(a...); return r }

//go:uintptrescapes
func k(n string, a ...uintptr) uintptr { r, _, _ := kernel32.NewProc(n).Call(a...); return r }

func w(s string) unsafe.Pointer { p, _ := syscall.UTF16PtrFromString(s); return unsafe.Pointer(p) }

func anotar(arq, s string) {
	f, err := os.OpenFile(arq, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o600)
	if err == nil {
		fmt.Fprintln(f, s)
		f.Close()
	}
}

func main() {
	runtime.LockOSThread()
	switch strings.ToLower(filepath.Base(os.Args[0])) {
	case "msedge.exe":
		janela()
	case "cloudflared.exe":
		fmt.Fprintln(os.Stderr, "INF https://de-mentira.trycloudflare.com\nINF Registered tunnel connection")
		time.Sleep(time.Hour)
	default:
		if os.Args[1] == "copiar" {
			copiar(os.Args[2])
			return
		}
		// mandar CLASSE MENSAGEM W: espera a resposta, como o Windows faz ao desligar
		h := u("FindWindowW", uintptr(w(os.Args[2])), 0)
		m, _ := strconv.ParseUint(os.Args[3], 0, 32)
		p, _ := strconv.ParseUint(os.Args[4], 0, 32)
		var resposta uintptr
		ok := u("SendMessageTimeoutW", h, uintptr(m), uintptr(p), 0, 2, 5000, uintptr(unsafe.Pointer(&resposta)))
		os.WriteFile(`C:\resposta.txt`, fmt.Appendf(nil, "achou=%v respondeu=%v resposta=%d\n", h != 0, ok != 0, resposta), 0o600)
	}
}

func copiar(s string) {
	t, _ := syscall.UTF16FromString(s)
	u("OpenClipboard", 0)
	u("EmptyClipboard")
	h := k("GlobalAlloc", 2, uintptr(len(t)*2))
	p := k("GlobalLock", h)
	copy(unsafe.Slice((*uint16)(*(*unsafe.Pointer)(unsafe.Pointer(&p))), len(t)), t)
	k("GlobalUnlock", h)
	u("SetClipboardData", 13, h)
	u("CloseClipboard")
}

type classe struct {
	tam, estilo                uint32
	proc                       uintptr
	a, b                       int32
	inst, icone, cursor, fundo uintptr
	menu, nome                 *uint16
	peq                        uintptr
}

type msg struct {
	h    uintptr
	m    uint32
	w, l uintptr
	t    uint32
	x, y int32
	r    uint32
}

// janela obedece a C:\titulo.txt (FECHAR fecha) e anota em C:\janela.txt o que fizeram com ela.
// C:\demora.txt diz quantos segundos a página leva para carregar.
func janela() {
	anotar(`C:\args.txt`, strings.Join(os.Args[1:], " "))
	carregou := time.Now()
	if b, err := os.ReadFile(`C:\demora.txt`); err == nil {
		n, _ := strconv.Atoi(strings.TrimSpace(string(b)))
		carregou = carregou.Add(time.Duration(n) * time.Second)
	}
	nome, _ := syscall.UTF16PtrFromString("Chrome_WidgetWin_1")
	inst := k("GetModuleHandleW", 0)
	cl := classe{inst: inst, fundo: 6, nome: nome, proc: syscall.NewCallback(func(h uintptr, m uint32, a, b uintptr) uintptr {
		if m == 2 {
			anotar(`C:\janela.txt`, "fechada")
			u("PostQuitMessage", 0)
			return 0
		}
		return u("DefWindowProcW", h, uintptr(m), a, b)
	})}
	cl.tam = uint32(unsafe.Sizeof(cl))
	u("RegisterClassExW", uintptr(unsafe.Pointer(&cl)))
	h := u("CreateWindowExW", 0, uintptr(unsafe.Pointer(nome)), uintptr(w("localhost")), 0x10CF0000, 560, 60, 420, 300, 0, 0, inst, 0)
	u("SetTimer", h, 1, 100, 0)
	titulo, visto, entrou := "", "", false
	var m msg
	for int32(u("GetMessageW", uintptr(unsafe.Pointer(&m)), 0, 0, 0)) > 0 {
		if m.m == 0x113 && time.Now().After(carregou) {
			t := "Sala | Os Cria\u2062"
			if b, err := os.ReadFile(`C:\titulo.txt`); err == nil {
				t = string(b)
			}
			if t == "FECHAR" {
				u("DestroyWindow", h)
				continue
			}
			if t != titulo {
				titulo = t
				u("SetWindowTextW", h, uintptr(w(t)))
			}
			if !entrou {
				entrou = true
				go ponte()
			}
			alfa, modo, e := byte(255), uint32(0), u("GetWindowLongPtrW", h, ^uintptr(19))
			if e&0x80000 != 0 {
				u("GetLayeredWindowAttributes", h, 0, uintptr(unsafe.Pointer(&alfa)), uintptr(unsafe.Pointer(&modo)))
			}
			if s := fmt.Sprintf("opaca=%d%% porCima=%v", int(alfa)*100/255, e&8 != 0); s != visto {
				visto = s
				anotar(`C:\janela.txt`, s)
			}
		}
		u("TranslateMessage", uintptr(unsafe.Pointer(&m)))
		u("DispatchMessageW", uintptr(unsafe.Pointer(&m)))
	}
}

// ponte faz o que a página faz no programa do amigo: deixa um pedido aberto enquanto existe.
func ponte() {
	a := strings.Join(os.Args, " ")
	onde := regexp.MustCompile(`http://localhost:\d+/`).FindString(a)
	if !strings.Contains(a, "app=1") || onde == "" {
		return
	}
	r, err := http.Get(onde + "app/vivo")
	if err == nil {
		anotar(`C:\janela.txt`, "ponte ligada")
		_, err = r.Body.Read(make([]byte, 1))
	}
	anotar(`C:\janela.txt`, "ponte caiu: "+err.Error())
}
