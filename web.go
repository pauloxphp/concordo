// Concordo: sala de voz, tela e conversa para um grupo de amigos.
//
// Criado por Paulo (pauloxphp). Copyright (c) 2026.
package main

import (
	"embed"
	"io/fs"
)

const (
	versao = "3.0"
	autor  = "Paulo (pauloxphp)"
)

//go:embed web
var embutido embed.FS

func paginas() fs.FS {
	f, err := fs.Sub(embutido, "web")
	if err != nil {
		panic(err) // só aconteceria com o programa montado errado
	}
	return f
}
