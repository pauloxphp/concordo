package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

// Roda o cloudflared de verdade contra um serviço de endereços de mentira. Só a
// ligação final com a Cloudflare fica de fora. Precisa de CLOUDFLARED=caminho.
func TestCloudflaredDeVerdade(t *testing.T) {
	exe := os.Getenv("CLOUDFLARED")
	if exe == "" {
		t.Skip("sem CLOUDFLARED")
	}
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		io.Copy(io.Discard, r.Body)
		json.NewEncoder(w).Encode(map[string]any{"success": true, "result": map[string]any{
			"id": "7e2b8f4e-9c37-4a54-8b0e-3f7d5f2a1c11", "name": "x", "hostname": "resenha-de-teste.trycloudflare.com",
			"account_tag": "abc", "secret": base64.StdEncoding.EncodeToString(make([]byte, 32))}})
	}))
	defer api.Close()
	pasta := t.TempDir()
	tn := &tunel{exe: exe, alvo: "http://127.0.0.1:1", pasta: pasta, extra: []string{"--quick-service", api.URL}, avisar: func(s situacao) { t.Logf("%+v", s) }}
	ctx, fim := context.WithTimeout(context.Background(), 8*time.Second)
	defer fim()
	tn.abrir(ctx)
	b, _ := os.ReadFile(filepath.Join(pasta, "tunel.log"))
	if e := achaEndereco.FindString(string(b)); e != "https://resenha-de-teste.trycloudflare.com" {
		t.Fatalf("endereço não reconhecido:\n%s", b)
	}
	t.Logf("%s", b)
}

// Um cloudflared de mentira, com as mesmas linhas do verdadeiro, exercita o
// caminho até "no ar", a queda e a volta com outro endereço.
func TestTunelCaiEVolta(t *testing.T) {
	if _, err := exec.LookPath("sh"); err != nil {
		t.Skip("sem sh")
	}
	pasta := t.TempDir()
	exe := filepath.Join(pasta, "falso")
	os.WriteFile(exe, []byte(`#!/bin/sh
n=$(cat "`+pasta+`/n" 2>/dev/null || echo 0); n=$((n+1)); echo $n > "`+pasta+`/n"
echo "INF Requesting new quick Tunnel on trycloudflare.com..." >&2
echo "INF |  https://sala-$n.trycloudflare.com  |" >&2
echo "INF Registered tunnel connection connIndex=0" >&2
[ $n = 1 ] && { echo "ERR Lost connection with the edge" >&2; exit 1; }
sleep 30
`), 0o700)
	vindo := make(chan situacao, 20)
	ctx, fim := context.WithTimeout(context.Background(), 10*time.Second)
	defer fim()
	go (&tunel{exe: exe, alvo: "x", pasta: pasta, avisar: func(s situacao) { vindo <- s }}).manter(ctx)
	var vi []string
	for len(vi) < 5 {
		select {
		case s := <-vindo:
			vi = append(vi, map[fase]string{fAbrindo: "abrindo", fNoAr: s.endereco, fErro: s.texto + " " + s.detalhe}[s.fase])
		case <-ctx.Done():
			t.Fatal(vi)
		}
	}
	quer := []string{"abrindo", "https://sala-1.trycloudflare.com", "Sem ligação com a internet da sala. Nova tentativa em 2 s. Lost connection with the edge", "abrindo", "https://sala-2.trycloudflare.com"}
	if strings.Join(vi, "|") != strings.Join(quer, "|") {
		t.Fatalf("%q", vi)
	}
}
