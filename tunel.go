package main

import (
	"bufio"
	"context"
	"errors"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

type fase int

const (
	fSemPrograma fase = iota // falta o cloudflared
	fBaixando
	fAbrindo
	fNoAr
	fErro
)

// situacao é o que a janela mostra sobre o túnel.
type situacao struct {
	fase     fase
	endereco string
	texto    string
	detalhe  string  // para o registro; é técnico e em inglês
	parte    float64 // do que está sendo baixado
}

// tunel liga a sala, que só existe dentro deste PC, a um endereço https na
// internet, usando o Cloudflare Tunnel. Nenhuma porta do roteador é aberta.
type tunel struct {
	exe      string
	alvo     string // http://127.0.0.1:porta
	pasta    string
	token    string // opcional: túnel fixo de uma conta Cloudflare
	fixo     string // endereço do túnel fixo
	extra    []string
	preparar func(*exec.Cmd) (depois func()) // detalhes do Windows
	avisar   func(situacao)
}

var (
	achaEndereco = regexp.MustCompile(`https://[a-z0-9-]+\.trycloudflare\.com`)
	achaErro     = regexp.MustCompile(`\b(ERR|FTL)\b\s+(.*)`)
)

// manter deixa o túnel aberto até ctx acabar, reabrindo se ele cair.
func (t *tunel) manter(ctx context.Context) {
	for falhas := 0; ctx.Err() == nil; {
		t.avisar(situacao{fase: fAbrindo})
		ini := time.Now()
		err := t.abrir(ctx)
		if ctx.Err() != nil {
			return
		}
		if time.Since(ini) > 2*time.Minute {
			falhas = 0
		}
		falhas++
		espera := min(time.Minute, time.Duration(falhas*falhas)*2*time.Second)
		t.avisar(situacao{fase: fErro, texto: fmt.Sprintf("Sem ligação com a internet da sala. Nova tentativa em %d s.", int(espera.Seconds())), detalhe: err.Error()})
		select {
		case <-time.After(espera):
		case <-ctx.Done():
		}
	}
}

func (t *tunel) abrir(ctx context.Context) error {
	// Uma configuração antiga do cloudflared no PC impediria o túnel rápido.
	vazio := filepath.Join(t.pasta, "tunel.yml")
	if err := os.WriteFile(vazio, nil, 0o600); err != nil {
		return err
	}
	args := []string{"tunnel", "--config", vazio, "--no-autoupdate"}
	if t.token != "" {
		args = append(args, "run")
	} else {
		args = append(args, append(t.extra, "--url", t.alvo)...)
	}
	c := exec.CommandContext(ctx, t.exe, args...)
	if t.token != "" {
		c.Env = append(os.Environ(), "TUNNEL_TOKEN="+t.token) // fora da linha de comando, que outros programas veem
	}
	saida, err := c.StderrPipe()
	if err != nil {
		return err
	}
	var depois func()
	if t.preparar != nil {
		depois = t.preparar(c)
	}
	if err := c.Start(); err != nil {
		return err
	}
	if depois != nil {
		depois()
	}
	registro, err := os.Create(filepath.Join(t.pasta, "tunel.log"))
	if err != nil {
		registro = nil
	} else {
		defer registro.Close()
	}
	endereco, ultimo := t.fixo, ""
	r := bufio.NewScanner(saida)
	r.Buffer(nil, 1<<20)
	for r.Scan() {
		l := r.Text()
		if registro != nil {
			fmt.Fprintln(registro, l)
		}
		if t.token == "" {
			if e := achaEndereco.FindString(l); e != "" && e != "https://api.trycloudflare.com" {
				endereco = e
			}
		}
		if m := achaErro.FindStringSubmatch(l); m != nil {
			ultimo = m[2]
		}
		if strings.Contains(l, "Registered tunnel connection") && endereco != "" {
			t.avisar(situacao{fase: fNoAr, endereco: endereco})
		}
	}
	io.Copy(io.Discard, saida)
	err = c.Wait()
	if ultimo != "" {
		return errors.New(curto(ultimo, 160))
	}
	if err == nil {
		err = errors.New("o programa do túnel fechou")
	}
	return err
}

func curto(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n]) + "..."
	}
	return s
}
