package main

import (
	"errors"
	"log"
	"os"
	"os/exec"
	"path/filepath"

	"golang.org/x/sys/windows/registry"
)

// A sala abre numa janela só dela, sem abas nem barra de endereço. Quem desenha a
// janela é o Edge, que já vem no Windows (ou o Chrome), com uma pasta separada:
// nada se mistura com o navegador que a pessoa usa no dia a dia.

func acharJanela() string {
	var tentar []string
	for _, v := range []string{"ProgramFiles(x86)", "ProgramFiles", "ProgramW6432", "LocalAppData"} {
		if d := os.Getenv(v); d != "" {
			tentar = append(tentar, filepath.Join(d, `Microsoft\Edge\Application\msedge.exe`), filepath.Join(d, `Google\Chrome\Application\chrome.exe`))
		}
	}
	for _, nome := range []string{"msedge.exe", "chrome.exe"} {
		for _, raiz := range []registry.Key{registry.LOCAL_MACHINE, registry.CURRENT_USER} {
			if k, err := registry.OpenKey(raiz, `SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\`+nome, registry.QUERY_VALUE); err == nil {
				if v, _, err := k.GetStringValue(""); err == nil {
					tentar = append(tentar, v)
				}
				k.Close()
			}
		}
	}
	for _, t := range tentar {
		if i, err := os.Stat(t); err == nil && !i.IsDir() {
			return t
		}
	}
	return ""
}

// abrirSala abre o endereço na janela própria. id separa um grupo do outro.
func abrirSala(endereco, id string) error {
	if trazerSala() {
		return nil
	}
	exe := acharJanela()
	local := os.Getenv("LocalAppData")
	if exe == "" || local == "" {
		log.Print("sem Edge nem Chrome: abrindo no navegador padrão")
		return abrirSite(endereco)
	}
	perfil := filepath.Join(pastaDoPrograma(local), "janela-"+id)
	args := []string{"--app=" + endereco + "&janela=1", "--user-data-dir=" + perfil, "--no-first-run", "--no-default-browser-check", "--disable-sync",
		"--disable-background-mode", "--disable-features=msForceBrowserSignIn,Translate", "--autoplay-policy=no-user-gesture-required",
		// Com um jogo por cima, o navegador acharia que ninguém está olhando e daria menos
		// processador para a voz e a tela.
		"--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-background-timer-throttling"}
	if _, err := os.Stat(perfil); errors.Is(err, os.ErrNotExist) {
		args = append(args, "--window-size=1280,800") // depois a janela lembra o tamanho
	}
	c := exec.Command(exe, args...)
	if err := c.Start(); err != nil {
		log.Print("abrindo a janela: ", err)
		return abrirSite(endereco)
	}
	return c.Process.Release()
}

// abrirSite usa o navegador normal da pessoa.
func abrirSite(endereco string) error {
	return exec.Command("rundll32.exe", "url.dll,FileProtocolHandler", endereco).Start()
}
