// Pacote nuvem coloca a sala na conta Cloudflare da pessoa.
//
// Criado por Paulo (pauloxphp). Copyright (c) 2026.
package nuvem

import (
	"crypto/sha256"
	_ "embed"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io/fs"
	"strings"
)

//go:embed worker.js
var worker []byte

// Modulo é um arquivo do programa que roda na Cloudflare.
type Modulo struct {
	Nome, Tipo string
	Dados      []byte
}

// Modulos junta o servidor e a página num programa só.
func Modulos(web fs.FS) ([]Modulo, error) {
	ms := []Modulo{{"worker.js", "application/javascript+module", worker}}
	var importa, lista strings.Builder
	err := fs.WalkDir(web, ".", func(nome string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasSuffix(nome, ".txt") {
			return err
		}
		b, err := fs.ReadFile(web, nome)
		if err != nil {
			return err
		}
		n, h := len(ms), sha256.Sum256(b)
		m := Modulo{fmt.Sprintf("p%d.bin", n), "application/octet-stream", b}
		ms = append(ms, m)
		chave, _ := json.Marshal(nome)
		fmt.Fprintf(&importa, "import p%d from './%s';\n", n, m.Nome)
		fmt.Fprintf(&lista, "  %s: { dados: p%d, etag: '\"%s\"' },\n", chave, n, hex.EncodeToString(h[:8]))
		return nil
	})
	paginas := importa.String() + "export const PAGINAS = {\n" + lista.String() + "};\n"
	return append(ms, Modulo{"paginas.js", "application/javascript+module", []byte(paginas)}), err
}
