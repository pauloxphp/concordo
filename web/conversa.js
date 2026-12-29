// Canal de conversa: histórico, mensagens, arquivos e figurinhas.
import { h, icone, botaoIcone, avatar, aviso, menu, confirmar, tamanho, guarda } from './base.js';

const EMOJIS = '😀 😂 🤣 😅 😍 😘 😎 🤔 🙄 😴 😭 😡 🤯 🥳 🤡 💀 👻 🤝 👍 👎 👏 🙏 💪 🤙 👀 🔥 ❤️ 💔 ✨ 💯 🎉 🎮 🎧 🎤 🖥️ 📷 🍕 🍔 🍺 ☕ ⚽ 🏆 🚀 💸 ⏰ ✅ ❌ ❓'.split(' ');
const diaHora = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const hora = new Intl.DateTimeFormat('pt-BR', { hour: '2-digit', minute: '2-digit' });
const dia = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' });

// formatar entende **forte**, *itálico*, `código`, ```bloco``` e links.
function formatar(texto) {
  const partes = [];
  const re = /```(?:\w*\n)?([\s\S]+?)```|`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|(https?:\/\/[^\s<>"]+)/g;
  let i = 0;
  for (const m of texto.matchAll(re)) {
    partes.push(texto.slice(i, m.index));
    i = m.index + m[0].length;
    if (m[1] != null) partes.push(h('pre', {}, m[1].replace(/\n$/, '')));
    else if (m[2] != null) partes.push(h('code', {}, m[2]));
    else if (m[3] != null) partes.push(h('strong', {}, m[3]));
    else if (m[4] != null) partes.push(h('em', {}, m[4]));
    else {
      let url = m[5], resto = '';
      while (/[.,;:!?)\]]$/.test(url) && !(url.endsWith(')') && url.includes('('))) { resto = url.at(-1) + resto; url = url.slice(0, -1); }
      partes.push(h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, url), resto);
    }
  }
  partes.push(texto.slice(i));
  return partes;
}

export class Conversa {
  canal = null; mensagens = new Map(); temMais = new Map(); pedindo = false;
  anexos = []; digitando = new Map(); #ultimoAviso = 0; #rascunhos = new Map();

  constructor(E) {
    this.E = E;
    this.lista = h('div', { classe: 'mensagens', role: 'log', 'aria-label': 'Mensagens', tabIndex: 0, onscroll: () => this.#rolou() });
    this.campo = h('textarea', { rows: 1, maxLength: 4000, 'aria-label': 'Escrever mensagem', oninput: () => { this.#crescer(); this.#avisarDigitando(); }, onkeydown: e => this.#tecla(e), onpaste: e => this.#colar(e) });
    this.bandeja = h('div', { classe: 'bandeja' });
    this.quem = h('p', { classe: 'digitando', 'aria-live': 'off' });
    this.arquivo = h('input', { type: 'file', multiple: true, hidden: true, onchange: () => { this.anexar(this.arquivo.files); this.arquivo.value = ''; } });
    const rosto = botaoIcone('rosto', 'Emojis', () => menu(rosto, [h('div', { classe: 'emojis' }, EMOJIS.map(x => h('button', { type: 'button', onclick: () => this.#inserir(x) }, x)))]));
    this.novas = h('button', { type: 'button', classe: 'novas', hidden: true, onclick: () => this.descer() }, 'Mensagens novas');
    this.el = h('section', { classe: 'conversa', ondragover: e => { e.preventDefault(); this.el.classList.add('soltar'); }, ondragleave: e => { if (!this.el.contains(e.relatedTarget)) this.el.classList.remove('soltar'); },
      ondrop: e => { e.preventDefault(); this.el.classList.remove('soltar'); this.anexar(e.dataTransfer.files); } },
    this.lista, this.novas,
    h('form', { classe: 'escrever', onsubmit: e => { e.preventDefault(); this.enviar(); } },
      this.bandeja,
      h('div', { classe: 'linha' }, botaoIcone('clipe', 'Enviar arquivo', () => this.arquivo.click()), this.campo, rosto, h('button', { type: 'submit', classe: 'bi enviar', title: 'Enviar', 'aria-label': 'Enviar' }, icone('enviar'))),
      this.quem, this.arquivo));
    setInterval(() => this.#mostrarDigitando(), 1000);
  }

  abrir(canal) {
    if (this.canal) this.#rascunhos.set(this.canal, this.campo.value);
    this.canal = canal;
    this.campo.value = this.#rascunhos.get(canal) ?? '';
    const c = this.E.canais.find(x => x.id === canal);
    this.campo.placeholder = c ? 'Mensagem em ' + c.nome : '';
    this.#crescer();
    this.novas.hidden = true;
    if (!this.mensagens.has(canal)) this.pedir(0);
    this.desenhar();
    this.descer();
  }

  pedir(antes) { this.pedindo = true; this.E.rede.mandar('historico', { canal: this.canal, antes }); }

  // Depois de uma queda, o histórico pode ter andado: busca de novo.
  recomecar() { this.mensagens.clear(); if (this.canal) this.pedir(0); }

  chegouHistorico({ canal, antes, mensagens, mais }) {
    this.pedindo = false;
    const velhas = antes ? this.mensagens.get(canal) ?? [] : [];
    this.mensagens.set(canal, [...mensagens, ...velhas]);
    this.temMais.set(canal, mais);
    if (canal !== this.canal) return;
    const deBaixo = this.lista.scrollHeight - this.lista.scrollTop;
    this.desenhar();
    if (antes) this.lista.scrollTop = this.lista.scrollHeight - deBaixo; else this.descer();
  }

  chegou({ canal, mensagem }) {
    this.digitando.delete(mensagem.de);
    const ms = this.mensagens.get(canal);
    if (!ms) return;
    ms.push(mensagem);
    if (canal !== this.canal) return;
    const embaixo = this.noFim(), minha = mensagem.de === this.E.eu;
    this.lista.querySelector('.vazio')?.remove();
    this.lista.append(...this.#linha(mensagem, ms.at(-2)));
    if (embaixo || minha) this.descer(); else this.novas.hidden = false;
    this.#mostrarDigitando();
  }

  apagada({ canal, id }) {
    const ms = this.mensagens.get(canal), i = ms?.findIndex(x => x.id === id) ?? -1;
    if (i < 0) return;
    ms.splice(i, 1);
    if (canal === this.canal) this.redesenhar();
  }

  // redesenhar refaz as mensagens sem sair do lugar: alguém apagou uma ou trocou de nome ou foto.
  redesenhar() { const y = this.lista.scrollTop; this.desenhar(); this.lista.scrollTop = y; }

  noFim() { return this.lista.scrollHeight - this.lista.scrollTop - this.lista.clientHeight < 80; }
  descer() { this.lista.scrollTop = this.lista.scrollHeight; this.novas.hidden = true; }

  desenhar() {
    const ms = this.mensagens.get(this.canal);
    if (!ms) { this.lista.replaceChildren(h('p', { classe: 'vazio' }, 'Carregando...')); return; }
    if (!ms.length) { this.lista.replaceChildren(h('p', { classe: 'vazio' }, 'Ninguém escreveu aqui ainda. Comece a conversa.')); return; }
    this.lista.replaceChildren(...ms.flatMap((m, i) => this.#linha(m, ms[i - 1])));
  }

  #linha(m, antes) {
    const d = new Date(m.em), a = antes && new Date(antes.em);
    const outroDia = !a || a.toDateString() !== d.toDateString();
    const junto = !outroDia && antes.de === m.de && m.em - antes.em < 5 * 60000;
    const p = this.E.pessoas.get(m.de), nome = p?.nome ?? m.nome, cor = p?.cor ?? m.cor;
    const posso = m.de === this.E.eu || this.E.pessoas.get(this.E.eu)?.dono;
    const el = h('article', { classe: 'msg' + (junto ? ' junto' : '') },
      junto ? h('time', { classe: 'lado', datetime: d.toISOString() }, hora.format(d)) : avatar({ nome, cor, foto: p?.foto }),
      h('div', { classe: 'miolo' },
        !junto && h('header', {}, h('b', { classe: 'nome cor' + cor }, nome), h('time', { datetime: d.toISOString() }, new Date().toDateString() === d.toDateString() ? hora.format(d) : diaHora.format(d))),
        m.texto && h('div', { classe: 'texto' }, formatar(m.texto)),
        m.anexos?.map(x => this.#anexo(x))),
      posso && botaoIcone('lixo', 'Apagar mensagem', async () => {
        if (await confirmar('Apagar a mensagem?', 'Ela some para todo mundo.', 'Apagar')) this.E.rede.mandar('apagar', { canal: this.canal, id: m.id });
      }, 'apagar'));
    return outroDia ? [h('p', { classe: 'dia' }, h('span', {}, dia.format(d))), el] : [el];
  }

  #anexo(a) {
    const url = `/arquivo/${a.id}/${encodeURIComponent(a.nome)}`;
    const segura = () => { const fim = this.noFim(); return () => { if (fim) this.descer(); }; };
    if (/^image\/(png|jpeg|gif|webp|avif)$/.test(a.tipo)) return h('a', { classe: 'imagem', href: url, target: '_blank', rel: 'noopener' }, h('img', { src: url, alt: a.nome, onload: segura() }));
    if (/^video\/(mp4|webm)$/.test(a.tipo)) return h('video', { classe: 'video', src: url, controls: true, preload: 'metadata' });
    if (/^(audio\/|application\/ogg)/.test(a.tipo)) return h('audio', { src: url, controls: true, preload: 'none' });
    return h('a', { classe: 'arquivo', href: url + '?baixar', download: a.nome }, icone('arquivo'), h('span', {}, h('b', {}, a.nome), h('small', {}, tamanho(a.tam))), icone('baixar'));
  }

  #rolou() {
    if (this.noFim()) this.novas.hidden = true;
    const ms = this.mensagens.get(this.canal);
    if (this.lista.scrollTop < 120 && ms?.length && this.temMais.get(this.canal) && !this.pedindo) this.pedir(ms[0].id);
  }

  // ---- Escrever ----

  #crescer() { this.campo.style.height = 'auto'; this.campo.style.height = Math.min(this.campo.scrollHeight, 180) + 'px'; }

  #tecla(e) {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && matchMedia('(pointer: fine)').matches) { e.preventDefault(); this.enviar(); }
  }

  #inserir(x) { const c = this.campo; c.setRangeText(x, c.selectionStart, c.selectionEnd, 'end'); this.#crescer(); c.focus(); }

  #colar(e) {
    const fs = [...e.clipboardData.files];
    if (fs.length) { e.preventDefault(); this.anexar(fs); }
  }

  anexar(arquivos) {
    for (const f of arquivos) {
      if (this.anexos.length >= 10) { aviso('São até 10 arquivos por mensagem.', true); break; }
      if (f.size > this.E.maxArquivo) { aviso(`${f.name} passa de ${this.E.maxArquivo / 1048576} MB.`, true); continue; }
      const barra = h('progress', { max: 1, value: 0 });
      const x = { pronto: false, el: null };
      const pedido = new XMLHttpRequest();
      x.tirar = () => { pedido.abort(); x.el.remove(); this.anexos = this.anexos.filter(y => y !== x); };
      x.el = h('div', { classe: 'peca' }, icone('arquivo'), h('span', {}, h('b', {}, f.name || 'imagem.png'), barra), botaoIcone('fechar', 'Tirar arquivo', x.tirar));
      pedido.upload.onprogress = e => { if (e.lengthComputable) barra.value = e.loaded / e.total; };
      pedido.onload = () => {
        if (pedido.status !== 200) { aviso(pedido.responseText.trim() || 'O arquivo não foi enviado.', true); x.tirar(); return; }
        x.id = JSON.parse(pedido.responseText).id; x.pronto = true; barra.value = 1; x.el.classList.add('pronta');
      };
      pedido.onerror = () => { aviso('O arquivo não foi enviado. Confira a conexão.', true); x.tirar(); };
      pedido.open('POST', '/enviar?nome=' + encodeURIComponent(f.name || 'imagem.png'));
      pedido.setRequestHeader('X-Token', guarda.ler('token', ''));
      pedido.send(f);
      this.anexos.push(x);
      this.bandeja.append(x.el);
    }
    this.campo.focus();
  }

  enviar() {
    const texto = this.campo.value.trim();
    if (!texto && !this.anexos.length) return;
    if (this.anexos.some(x => !x.pronto)) { aviso('Espere o arquivo terminar de subir.'); return; }
    if (!this.E.rede.mandar('mensagem', { canal: this.canal, texto, anexos: this.anexos.map(x => x.id) })) { aviso('Sem conexão. A mensagem continua aqui; tente de novo.', true); return; }
    this.campo.value = '';
    this.#rascunhos.delete(this.canal);
    this.anexos = [];
    this.bandeja.replaceChildren();
    this.#crescer();
  }

  // ---- Quem está digitando ----

  #avisarDigitando() {
    if (Date.now() - this.#ultimoAviso < 2500 || !this.campo.value) return;
    this.#ultimoAviso = Date.now();
    this.E.rede.mandar('digitando', { canal: this.canal });
  }

  alguemDigita({ canal, pessoa }) { if (pessoa !== this.E.eu) { this.digitando.set(pessoa, { canal, ate: Date.now() + 4000 }); this.#mostrarDigitando(); } }

  #mostrarDigitando() {
    const ns = [];
    for (const [p, d] of this.digitando) {
      if (d.ate < Date.now()) this.digitando.delete(p);
      else if (d.canal === this.canal) ns.push(this.E.pessoas.get(p)?.nome ?? 'Alguém');
    }
    const s = ns.length > 2 ? 'Várias pessoas estão digitando...' : ns.length ? ns.join(' e ') + (ns.length > 1 ? ' estão' : ' está') + ' digitando...' : '';
    if (this.quem.textContent !== s) this.quem.textContent = s;
  }
}
