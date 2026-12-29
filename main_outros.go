//go:build !windows

package main

import (
	"flag"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"time"

	"concordo/nuvem"
	"concordo/sala"
)

// Fora do Windows não há janela: serve para deixar a sala num servidor sempre
// ligado, atrás de um endereço https.
func main() {
	ouvir := flag.String("ouvir", "127.0.0.1:8777", "endereço local")
	pasta := flag.String("dados", "dados", "pasta da sala")
	endereco := flag.String("endereco", "", "endereço público, como https://sala.exemplo.com")
	exportar := flag.String("exportar-nuvem", "", "grava nesta pasta o programa que roda na Cloudflare e sai")
	flag.Parse()
	if *exportar != "" {
		ms, err := nuvem.Modulos(paginas())
		if err != nil {
			log.Fatal(err)
		}
		for _, m := range ms {
			if err := os.WriteFile(filepath.Join(*exportar, m.Nome), m.Dados, 0o644); err != nil {
				log.Fatal(err)
			}
		}
		return
	}

	s, err := sala.Abrir(*pasta)
	if err != nil {
		log.Fatal(err)
	}
	base := *endereco
	if base == "" {
		base = "http://" + *ouvir
	}
	s.PorEndereco(*endereco)
	if *endereco != "" {
		s.EnderecoFixo()
	}
	if s.Livre() {
		log.Printf("entrada livre: quem abrir %s entra", base)
	}
	log.Printf("dono:    %s/#chave=%s", base, s.Chave())
	log.Printf("convite: %s/#convite=%s", base, s.Convite())
	srv := &http.Server{Addr: *ouvir, Handler: s.Servidor(paginas()), ReadHeaderTimeout: 10 * time.Second}
	log.Fatal(srv.ListenAndServe())
}
