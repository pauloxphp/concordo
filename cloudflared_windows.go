package main

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

const enderecoCloudflared = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"

// acharCloudflared procura o programa do túnel: ao lado do Concordo, o que ele
// baixou e o que já estiver instalado no PC.
func acharCloudflared(pasta string) string {
	var cs []string
	if exe, err := os.Executable(); err == nil {
		cs = append(cs, filepath.Join(filepath.Dir(exe), "cloudflared.exe"))
	}
	cs = append(cs, filepath.Join(pasta, "cloudflared.exe"))
	for _, v := range []string{"ProgramFiles(x86)", "ProgramFiles"} {
		if d := os.Getenv(v); d != "" {
			cs = append(cs, filepath.Join(d, "cloudflared", "cloudflared.exe"))
		}
	}
	for _, c := range cs {
		if i, err := os.Stat(c); err == nil && !i.IsDir() {
			return c
		}
	}
	if c, err := exec.LookPath("cloudflared.exe"); err == nil {
		return c
	}
	return ""
}

type contador struct {
	io.Reader
	feito, total int64
	aviso        func(float64)
	avisou       time.Time // para não avisar a janela mais vezes do que ela consegue desenhar
}

func (c *contador) Read(b []byte) (int, error) {
	n, err := c.Reader.Read(b)
	c.feito += int64(n)
	if c.total > 0 && time.Since(c.avisou) >= 150*time.Millisecond {
		c.avisou = time.Now()
		c.aviso(float64(c.feito) / float64(c.total))
	}
	return n, err
}

// baixarCloudflared pega o programa oficial e só aceita se a assinatura digital
// for válida e da Cloudflare.
func baixarCloudflared(pasta string, aviso func(float64)) (string, error) {
	cli := http.Client{Timeout: 30 * time.Minute}
	resp, err := cli.Get(enderecoCloudflared)
	if err != nil {
		return "", fmt.Errorf("sem acesso ao GitHub: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("o GitHub respondeu %s", resp.Status)
	}
	parcial := filepath.Join(pasta, "cloudflared-baixando.exe")
	f, err := os.Create(parcial)
	if err != nil {
		return "", err
	}
	defer os.Remove(parcial)
	_, err = io.Copy(f, &contador{Reader: io.LimitReader(resp.Body, 300<<20), total: resp.ContentLength, aviso: aviso})
	if err = errors.Join(err, f.Close()); err != nil {
		return "", err
	}
	quem, err := assinante(parcial)
	if err != nil {
		return "", fmt.Errorf("a assinatura digital do arquivo não confere: %w", err)
	}
	if !strings.HasPrefix(strings.ToLower(quem), "cloudflare") {
		return "", fmt.Errorf("o arquivo está assinado por %q, não pela Cloudflare", quem)
	}
	final := filepath.Join(pasta, "cloudflared.exe")
	return final, os.Rename(parcial, final)
}

var (
	wintrust       = windows.NewLazySystemDLL("wintrust.dll")
	dadosDoEstado  = wintrust.NewProc("WTHelperProvDataFromStateData")
	assinanteDaCad = wintrust.NewProc("WTHelperGetProvSignerFromChain")
	certDaCadeia   = wintrust.NewProc("WTHelperGetProvCertFromChain")
)

// assinante confere a assinatura Authenticode e devolve o nome de quem assinou.
func assinante(arq string) (string, error) {
	p, err := windows.UTF16PtrFromString(arq)
	if err != nil {
		return "", err
	}
	d := &windows.WinTrustData{
		Size: uint32(unsafe.Sizeof(windows.WinTrustData{})), UIChoice: windows.WTD_UI_NONE,
		RevocationChecks: windows.WTD_REVOKE_NONE, UnionChoice: windows.WTD_CHOICE_FILE, StateAction: windows.WTD_STATEACTION_VERIFY,
		FileOrCatalogOrBlobOrSgnrOrCert: unsafe.Pointer(&windows.WinTrustFileInfo{Size: uint32(unsafe.Sizeof(windows.WinTrustFileInfo{})), FilePath: p}),
	}
	acao := windows.WINTRUST_ACTION_GENERIC_VERIFY_V2
	err = windows.WinVerifyTrustEx(windows.InvalidHWND, &acao, d)
	defer func() {
		d.StateAction = windows.WTD_STATEACTION_CLOSE
		windows.WinVerifyTrustEx(windows.InvalidHWND, &acao, d)
	}()
	if err != nil {
		return "", err
	}
	prov, _, _ := dadosDoEstado.Call(uintptr(d.StateData))
	if prov == 0 {
		return "", errors.New("sem dados da assinatura")
	}
	sig, _, _ := assinanteDaCad.Call(prov, 0, 0, 0)
	if sig == 0 {
		return "", errors.New("sem assinante")
	}
	cert, _, _ := certDaCadeia.Call(sig, 0)
	if cert == 0 {
		return "", errors.New("sem certificado")
	}
	// CRYPT_PROVIDER_CERT: tamanho (4 bytes + 4 de alinhamento) e o certificado.
	ctx := *(**windows.CertContext)(unsafe.Add(*(*unsafe.Pointer)(unsafe.Pointer(&cert)), 8))
	nome := make([]uint16, 256)
	n := windows.CertGetNameString(ctx, windows.CERT_NAME_SIMPLE_DISPLAY_TYPE, 0, nil, &nome[0], uint32(len(nome)))
	return windows.UTF16ToString(nome[:n]), nil
}

// prenderFilho faz o Windows fechar o túnel junto com o Concordo, até se ele
// travar, e não abre janela preta.
func prenderFilho(c *exec.Cmd) func() {
	c.SysProcAttr = &syscall.SysProcAttr{HideWindow: true, CreationFlags: windows.CREATE_NO_WINDOW}
	return func() {
		h, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE, false, uint32(c.Process.Pid))
		if err != nil {
			return
		}
		defer windows.CloseHandle(h)
		if t := trabalho(); t != 0 {
			windows.AssignProcessToJobObject(t, h)
		}
	}
}

var grupoDeProcessos windows.Handle

func trabalho() windows.Handle {
	if grupoDeProcessos != 0 {
		return grupoDeProcessos
	}
	h, err := windows.CreateJobObject(nil, nil)
	if err != nil {
		return 0
	}
	i := windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION{BasicLimitInformation: windows.JOBOBJECT_BASIC_LIMIT_INFORMATION{LimitFlags: windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE}}
	if _, err := windows.SetInformationJobObject(h, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&i)), uint32(unsafe.Sizeof(i))); err != nil {
		return 0
	}
	grupoDeProcessos = h // fica aberto até o programa acabar
	return h
}
