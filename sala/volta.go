package sala

import (
	"errors"
	"fmt"
	"log"
	"syscall"
	"time"
)

// Voz, câmera e tela vão direto de um PC para o outro. Se só a ligação com a sala
// cai, elas podem continuar: a sala guarda o lugar da pessoa por um tempo e, na
// volta, ela retoma o mesmo número. Os outros nem percebem.

const (
	espereVolta  = 25 * time.Second
	maxGuardados = 300
	maxRegistro  = 1000
)

// novoSID sorteia o número de uma conexão. A segunda metade prova que foi esta
// sala que o deu a esta pessoa; assim ele vale mesmo se a sala reiniciar.
func (s *Sala) novoSID(p *Pessoa) string {
	n := novoID()
	return n + s.selo(n, p)
}

func (s *Sala) selo(n string, p *Pessoa) string {
	return resumo("sid/" + s.c.Chave + "/" + p.ID + "/" + n)[:16]
}

func (s *Sala) meuSID(sid string, p *Pessoa) bool {
	return len(sid) == 32 && igual(sid[16:], s.selo(sid[:16], p))
}

// retomar troca a conexão antiga pela nova, que fica com o lugar na voz e com os
// sinais que chegaram enquanto a pessoa estava fora.
func (s *Sala) retomar(c *conexao, sid string) (guardados [][]byte) {
	if !s.meuSID(sid, c.p) {
		c.sid = s.novoSID(c.p)
		return nil
	}
	c.sid = sid
	if velha := s.conexoes[sid]; velha != nil {
		c.voz, guardados = velha.voz, velha.guardados
		if velha.fora.IsZero() {
			velha.fechar() // meio aberta: ela só não sabia que tinha caído
		} else {
			s.registrar("%s voltou depois de %.1f s", c.p.Nome, time.Since(velha.fora).Seconds())
		}
	}
	return guardados
}

// caiu cuida de uma conexão que acabou. saiu = a pessoa fechou de propósito.
func (s *Sala) caiu(c *conexao, saiu bool, motivo string) {
	if s.conexoes[c.sid] != c {
		return // já foi trocada por outra
	}
	if saiu {
		s.registrar("%s saiu", c.p.Nome)
	} else {
		s.registrar("%s caiu (%s)", c.p.Nome, motivo)
	}
	if saiu || c.calou || c.voz == nil || s.pessoa(c.p.ID) == nil {
		delete(s.conexoes, c.sid)
		s.mudou()
		return
	}
	c.fora = time.Now()
	time.AfterFunc(espereVolta, func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if s.conexoes[c.sid] == c {
			s.registrar("%s não voltou", c.p.Nome)
			delete(s.conexoes, c.sid)
			s.mudou()
		}
	})
}

// registrar escreve no registro que o dono pode salvar para achar problemas. Nunca
// leva mensagem, senha, convite nem endereço de ninguém.
func (s *Sala) registrar(f string, a ...any) {
	t := fmt.Sprintf(f, a...)
	log.Print(t)
	s.registro = append(s.registro, anotacao{time.Now().UnixMilli(), t})
	if n := len(s.registro); n > maxRegistro {
		s.registro = append(s.registro[:0:0], s.registro[n-maxRegistro/2:]...)
	}
}

// falhou registra um erro do disco só com o motivo: o caminho do arquivo leva o nome da
// pessoa no Windows.
func (s *Sala) falhou(oque string, err error) {
	var motivo syscall.Errno
	if errors.As(err, &motivo) {
		err = motivo
	}
	s.registrar("o PC não conseguiu %s: %v", oque, err)
}

// Registrar é o mesmo que registrar, para o resto do programa.
func (s *Sala) Registrar(t string) { s.mu.Lock(); s.registrar("%s", t); s.mu.Unlock() }

type anotacao struct {
	Em    int64  `json:"em"`
	Texto string `json:"texto"`
}
