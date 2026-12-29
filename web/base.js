// Peças usadas por todas as telas. Nada aqui usa innerHTML: tudo o que vem de
// outra pessoa entra na página como texto, nunca como código.

export function h(tag, props = {}, ...filhos) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'classe') el.className = v;
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...filhos.flat(3).filter(f => f != null && f !== false));
  return el;
}

const TRACOS = {
  mic: 'M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3zM5 11a7 7 0 0 0 14 0M12 18v3',
  micOff: 'M9 9v3a3 3 0 0 0 5 2.2M15 11V6a3 3 0 0 0-5.8-1M5 11a7 7 0 0 0 11 5.7M19 11a7 7 0 0 1-.6 2.8M12 18v3M4 3l16 18',
  fone: 'M4 14v-2a8 8 0 0 1 16 0v2M4 14h3v6H5a1 1 0 0 1-1-1zM20 14h-3v6h2a1 1 0 0 0 1-1z',
  foneOff: 'M4 14v-2a8 8 0 0 1 2.5-5.8M9.5 4.4A8 8 0 0 1 20 12v2M4 14h3v6H5a1 1 0 0 1-1-1zM20 14h-3l3 3.4M4 3l16 18',
  camera: 'M3 7a1 1 0 0 1 1-1h10a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM15 11l6-4v10l-6-4',
  cameraOff: 'M10 6h4a1 1 0 0 1 1 1v4l6-4v10M15 17.5a1 1 0 0 1-1 .5H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1M4 3l16 18',
  tela: 'M4 4h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8 20h8M12 16v4M12 13V7.5M9.5 9.8 12 7.3l2.5 2.5',
  telaParar: 'M4 4h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zM8 20h8M12 16v4M9.5 7.5l5 5M14.5 7.5l-5 5',
  sair: 'M3.5 14.5c-.8-.9-.7-2.3.2-3.2C8 7.2 16 7.2 20.3 11.3c.9.9 1 2.3.2 3.2l-1 1c-.5.5-1.3.6-1.9.2l-2.3-1.5a1.4 1.4 0 0 1-.6-1.2v-1.5a11 11 0 0 0-5.4 0V13c0 .5-.2.9-.6 1.2l-2.3 1.5c-.6.4-1.4.3-1.9-.2z',
  config: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2.5v3M12 18.5v3M2.5 12h3M18.5 12h3M5.3 5.3l2.1 2.1M16.6 16.6l2.1 2.1M5.3 18.7l2.1-2.1M16.6 7.4l2.1-2.1',
  enviar: 'M4 12 20 4l-5 16-4-6.5zM11 13.5 20 4',
  clipe: 'M20 11.5 12 19.5a5 5 0 0 1-7-7L13.5 4a3.3 3.3 0 0 1 4.7 4.7l-8.3 8.2a1.7 1.7 0 0 1-2.4-2.4L15 7',
  mais: 'M12 5v14M5 12h14',
  hash: 'M9 4 7 20M17 4l-2 16M4 9h16.5M3.5 15H20',
  som: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11',
  fechar: 'M6 6l12 12M18 6 6 18',
  link: 'M10 14a4 4 0 0 0 5.7 0l3.2-3.2a4 4 0 0 0-5.7-5.7L12 6.3M14 10a4 4 0 0 0-5.7 0l-3.2 3.2a4 4 0 0 0 5.7 5.7l1.2-1.2',
  baixar: 'M12 4v11M7.5 11l4.5 4.5 4.5-4.5M5 20h14',
  lixo: 'M4 7h16M9.5 7V4.5h5V7M6 7l1 13h10l1-13M10 11v5.5M14 11v5.5',
  lapis: 'M4 20l1-4.5L16 4.5l3.5 3.5L8.5 19zM13.5 7l3.5 3.5',
  chave: 'M14.5 4a5.500 5.500 0 1 0 0 11 5.500 5.500 0 0 0 0-11zM10.500 13.500 4 20M6.500 17.500l2.500 2.500M15.500 8.500v.5',
  coroa: 'M4 18h16M4 15l-1-8 5 3.5L12 5l4 5.5L21 7l-1 8z',
  cheia: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  janelinha: 'M3 6a1 1 0 0 1 1-1h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM12 12h6v4.5h-6z',
  menu: 'M4 7h16M4 12h16M4 17h16',
  pessoas: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7zM2.5 20a6.5 6.5 0 0 1 13 0M16 4.5a3.5 3.5 0 0 1 0 6.3M18 14.5a6.5 6.5 0 0 1 3.5 5.5',
  conversa: 'M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z',
  rosto: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM8.5 14a4 4 0 0 0 7 0M9 9.5v.5M15 9.5v.5',
  arquivo: 'M6 3h8l5 5v12a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM14 3v5h5',
  certo: 'M5 12.5l4.5 4.5L19 7.5',
};

export function icone(nome) {
  const NS = 'http://www.w3.org/2000/svg';
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'icone');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(NS, 'path');
  p.setAttribute('d', TRACOS[nome]);
  s.append(p);
  return s;
}

// botaoIcone sempre tem nome para leitor de tela e dica ao passar o mouse.
export function botaoIcone(nome, dica, acao, classe = '') {
  return h('button', { type: 'button', classe: 'bi ' + classe, title: dica, 'aria-label': dica, onclick: acao }, icone(nome));
}

// avatar mostra a foto da pessoa; sem foto, as iniciais na cor dela.
export function avatar({ nome, cor, foto }, classe = '') {
  if (foto) return h('img', { classe: `avatar foto ${classe}`, src: `arquivo/${foto}/foto`, alt: '', loading: 'lazy', draggable: false });
  const partes = (nome || '?').trim().split(/\s+/);
  const letras = [...partes[0]][0] + (partes.length > 1 ? [...partes.at(-1)][0] : '');
  return h('span', { classe: `avatar cor${cor} ${classe}`, 'aria-hidden': 'true' }, letras.toUpperCase());
}

// ---- Preferências guardadas no navegador ----

// O prefixo é do primeiro nome do programa; trocar tiraria todo mundo da conta.
export const guarda = {
  ler(k, padrao = null) {
    try { const v = localStorage.getItem('resenha.' + k); return v == null ? padrao : JSON.parse(v); } catch { return padrao; }
  },
  por(k, v) { try { localStorage.setItem('resenha.' + k, JSON.stringify(v)); } catch { /* navegação privada */ } },
  tirar(k) { try { localStorage.removeItem('resenha.' + k); } catch { /* idem */ } },
};

// ---- Avisos, janelas e menus ----

export function aviso(texto, ruim = false) {
  const el = h('div', { classe: 'aviso' + (ruim ? ' ruim' : ''), role: 'status' }, texto);
  document.getElementById('avisos').append(el);
  setTimeout(() => el.remove(), ruim ? 7000 : 3500);
}

export function janela(titulo, corpo, { rodape = [], classe = '', aoFechar } = {}) {
  const d = h('dialog', { classe: 'janela ' + classe, 'aria-label': titulo });
  const fechar = () => d.close();
  d.append(
    h('header', {}, h('h2', {}, titulo), botaoIcone('fechar', 'Fechar', fechar)),
    h('div', { classe: 'corpo' }, corpo),
    rodape.length ? h('footer', {}, rodape) : '');
  d.addEventListener('close', () => { d.remove(); aoFechar?.(); });
  d.addEventListener('pointerdown', e => { if (e.target === d) fechar(); });
  document.body.append(d);
  d.showModal();
  return { el: d, fechar };
}

export function perguntar(titulo, { rotulo, valor = '', ok = 'Salvar' }) {
  return new Promise(res => {
    const campo = h('input', { type: 'text', value: valor, maxLength: 24, id: 'campo-pergunta', autocomplete: 'off' });
    let saida = null;
    const f = h('form', { onsubmit: e => { e.preventDefault(); if (campo.value.trim()) { saida = campo.value.trim(); j.fechar(); } } },
      h('label', { for: 'campo-pergunta' }, rotulo), campo,
      h('div', { classe: 'acoes' }, h('button', { type: 'submit', classe: 'botao cheio' }, ok)));
    const j = janela(titulo, f, { classe: 'pequena', aoFechar: () => res(saida) });
    campo.select();
  });
}

export function confirmar(titulo, texto, ok) {
  return new Promise(res => {
    let sim = false;
    const j = janela(titulo, h('p', {}, texto), {
      classe: 'pequena', aoFechar: () => res(sim),
      rodape: [h('button', { type: 'button', classe: 'botao', onclick: () => j.fechar() }, 'Voltar'),
        h('button', { type: 'button', classe: 'botao perigo', onclick: () => { sim = true; j.fechar(); } }, ok)],
    });
  });
}

let menuAberto = null;
export function menu(perto, itens) {
  menuAberto?.remove();
  const m = h('div', { classe: 'menu', role: 'menu' }, itens.filter(Boolean).map(i => i instanceof Node ? i :
    h('button', { type: 'button', role: 'menuitem', classe: i.perigo ? 'perigo' : '', onclick: () => { fechar(); i.acao(); } }, i.icone && icone(i.icone), i.nome)));
  const fechar = () => { m.remove(); document.removeEventListener('pointerdown', fora, true); document.removeEventListener('keydown', tecla, true); menuAberto = null; };
  const fora = e => { if (!m.contains(e.target)) fechar(); };
  const tecla = e => { if (e.key === 'Escape') { fechar(); perto.focus?.(); } };
  document.body.append(m);
  menuAberto = m;
  const r = perto.getBoundingClientRect(), t = m.getBoundingClientRect();
  m.style.left = Math.max(8, Math.min(r.left, innerWidth - t.width - 8)) + 'px';
  m.style.top = (r.bottom + 6 + t.height > innerHeight ? Math.max(8, r.top - t.height - 6) : r.bottom + 6) + 'px';
  setTimeout(() => { document.addEventListener('pointerdown', fora, true); document.addEventListener('keydown', tecla, true); });
  m.querySelector('button, input')?.focus();
}

export async function copiar(texto, feito = 'Copiado.') {
  try { await navigator.clipboard.writeText(texto); aviso(feito); }
  catch { await janela('Copie o texto', h('textarea', { readOnly: true, rows: 3 }, texto)); }
}

export function tamanho(b) {
  if (b < 1024) return b + ' B';
  if (b < 1048576) return Math.round(b / 1024) + ' KB';
  return (b / 1048576).toFixed(1).replace('.', ',') + ' MB';
}
