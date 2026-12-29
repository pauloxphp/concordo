// Temas da página. Cada pessoa escolhe o seu nos Ajustes. As cores e a arte de cada um
// estão no estilo.css; temas/cedo.js aplica a escolha antes de a página aparecer.
import { h, guarda } from './base.js';
import { noPrograma, lerJanela, mudarJanela } from './janela.js';

const TEMAS = {
  auto: { nome: 'Automático' }, claro: { nome: 'Claro' }, escuro: { nome: 'Escuro' },
  miami: { nome: 'Estilo GTA VI' }, blocos: { nome: 'Estilo Minecraft' }, vidro: { nome: 'Transparente' },
};
const raiz = document.documentElement;
const faixa = document.head.appendChild(h('meta', { name: 'theme-color' })); // pinta a barra do navegador no celular
const atual = () => { const t = guarda.ler('tema', 'auto'); return TEMAS[t] ? t : 'auto'; };

function aplicarTema() {
  const t = atual();
  if (t === 'auto') delete raiz.dataset.tema; else raiz.dataset.tema = t;
  // Com o jogo aparecendo atrás, o texto apagado ganha força.
  raiz.toggleAttribute('data-vazada', lerJanela().transparencia > 0);
  faixa.content = getComputedStyle(raiz).getPropertyValue('--fundo').trim();
}

function amostra(t) {
  return h('span', { classe: 'amostra', 'data-tema': t, 'aria-hidden': 'true' }, h('i'), h('i'), h('i'), h('i'));
}

export function secaoTemas() {
  const no = noPrograma();
  const barra = h('input', { type: 'range', id: 'aj-vazada', min: 0, max: 7, step: 1, oninput: () => porTransparencia(Number(barra.value)) });
  const quanto = h('output', { for: 'aj-vazada' });
  const mostrar = v => { barra.value = v; quanto.textContent = v ? v + '0%' : '0%'; barra.setAttribute('aria-valuetext', quanto.textContent); };
  const porTransparencia = v => {
    mudarJanela({ transparencia: v });
    if (atual() === 'vidro') guarda.por('vidro', v); // para voltar igual se a pessoa sair do tema e escolher de novo
    mostrar(v); aplicarTema();
  };
  const escolher = t => {
    guarda.por('tema', t);
    if (no) porTransparencia(t === 'vidro' ? guarda.ler('vidro', 3) : 0); else aplicarTema();
  };
  mostrar(lerJanela().transparencia);
  return h('section', {}, h('h3', { id: 'aj-tema' }, 'Tema'),
    h('div', { classe: 'temas', role: 'radiogroup', 'aria-labelledby': 'aj-tema' }, Object.entries(TEMAS).map(([t, { nome }]) =>
      h('label', { classe: 'tema' }, h('input', { type: 'radio', name: 'aj-tema', value: t, checked: t === atual(), onchange: () => escolher(t) }),
        t === 'auto' ? h('span', { classe: 'dupla' }, amostra('claro'), amostra('escuro')) : amostra(t), h('span', {}, nome)))),
    no && [h('label', { for: 'aj-vazada' }, 'Transparência da janela'), h('div', { classe: 'deslizar' }, barra, quanto),
      h('label', { classe: 'marca' }, h('input', { type: 'checkbox', checked: lerJanela().porCima, onchange: e => mudarJanela({ porCima: e.target.checked }) }), 'Deixar por cima do jogo'),
      h('small', { classe: 'dica' }, 'Até 30%, as letras aparecem bem com qualquer jogo atrás. Para ficar por cima, o jogo precisa estar em janela ou em tela cheia sem borda.')]);
}

aplicarTema();
matchMedia('(prefers-color-scheme: light)').addEventListener('change', () => aplicarTema());
