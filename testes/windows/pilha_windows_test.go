//go:build pilha

package main

import "testing"

//go:noinline
func fundo(n int, f func()) byte {
	var b [64]byte
	b[n%64] = byte(n)
	if n == 0 {
		f()
		return b[0]
	}
	return b[1] + fundo(n-1, f)
}

func TestPilha(t *testing.T) {
	a, b := janelaDaSala(), janelaDaSala()
	t.Log("primeira e segunda chamadas acharam:", a != 0, b != 0)
	if a == 0 && b == 0 {
		t.Fatal("falta a janela marcada")
	}
	errou, n := 0, 0
	for d := range 600 {
		pronto := make(chan uintptr)
		go func() { var h uintptr; fundo(d, func() { h = janelaDaSala() }); pronto <- h }()
		if n++; <-pronto == 0 {
			errou++
		}
	}
	t.Logf("não achou a janela em %d de %d", errou, n)
	if errou > 0 {
		t.Fail()
	}
}
