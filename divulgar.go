package main

import (
	"context"
	"log"
	"time"

	"concordo/amigos"
	"concordo/sala"
)

// divulgar mantém o recado com o endereço da sala em dia, para o programa dos
// amigos achar. Repete de tempos em tempos porque o quadro esquece em 12 horas.
func divulgar(ctx context.Context, s *sala.Sala, quadro string) {
	var ultimo string // o endereço que está no quadro
	var grupo amigos.Grupo
	var quando, tentar time.Time
	falhas := 0
	for {
		r, g := s.Recado(), s.Amigos(quadro)
		mudou := r.Endereco != ultimo || g != grupo || time.Since(quando) > 2*time.Hour
		if r.Endereco != "" && mudou && time.Now().After(tentar) {
			x := r
			x.Em = time.Now().UnixMilli()
			if err := g.Publicar(ctx, x); err != nil {
				falhas++
				tentar = time.Now().Add(min(5*time.Minute, time.Duration(falhas*falhas)*5*time.Second))
				log.Print("avisando o programa dos amigos: ", err)
			} else {
				falhas, ultimo, grupo, quando = 0, r.Endereco, g, time.Now()
				log.Print("programa dos amigos avisado")
			}
		}
		select {
		case <-ctx.Done():
			// Fechando: avisa que a sala saiu do ar, sem esperar muito.
			if ultimo != "" {
				fim, solta := context.WithTimeout(context.Background(), 4*time.Second)
				grupo.Publicar(fim, amigos.Recado{Grupo: grupo.Nome, Em: time.Now().UnixMilli()})
				solta()
			}
			return
		case <-time.After(2 * time.Second):
		}
	}
}
