// Palco: quem está no canal de voz, as câmeras e as telas.
import { h, icone, botaoIcone, avatar, aviso, menu, guarda } from './base.js';

// medida diz o tamanho e os quadros que estão mesmo passando, e o que segura quando algo segura.
function medida(m, eu) {
  if (!m?.a || m.fps == null) return '';
  const parada = eu ? m.captura < 10 : m.fps < 10; // tela sem movimento manda poucos quadros, e isso não é defeito
  const porque = eu ? { internet: m.so ? `a internet de ${m.so} está segurando` : 'a internet está segurando', pc: 'seu PC está segurando' }[m.motivo]
    : m.perda > 3 ? 'a internet está perdendo pedaços' : m.atraso > 15 ? 'seu PC não está dando conta' : '';
  return `${m.a}p` + (parada ? '' : ` a ${Math.round(m.fps)} quadros`) + (porque ? ', ' + porque : '');
}

export class Palco {
  #quadros = new Map(); foco = null;

  constructor(E) {
    this.E = E;
    this.grade = h('div', { classe: 'grade' });
    this.el = h('section', { classe: 'palco' }, this.grade);
    E.voz.addEventListener('medido', () => { if (this.el.isConnected) for (const v of E.voz_) this.#medidas(v); });
  }

  desenhar() {
    const { E } = this, { voz } = E;
    const gente = E.voz_.filter(v => v.canal === voz.canal);
    const vivos = new Set();
    for (const v of gente) {
      const p = E.pessoas.get(v.pessoa), eu = v.sid === voz.sid, par = voz.pares.get(v.sid);
      if (!p) continue;
      vivos.add(v.sid);
      this.#pessoa(v, p, eu, par);
      if (v.tela) { vivos.add(v.sid + ':tela'); this.#tela(v, p, eu, par); }
    }
    for (const [k, q] of this.#quadros) if (!vivos.has(k)) { if (this.foco === k) this.foco = null; q.el.remove(); this.#quadros.delete(k); }
    if (this.foco && !this.#quadros.get(this.foco)?.video.srcObject) this.foco = null;
    const n = this.#quadros.size;
    this.grade.style.setProperty('--n', n - 1); // miniaturas embaixo do quadro grande
    this.grade.dataset.n = this.foco && n > 1 ? 'foco' : n <= 1 ? '1' : n <= 4 ? '2' : n <= 9 ? '3' : '4';
    for (const [k, q] of this.#quadros) q.el.classList.toggle('focado', k === this.foco);
    this.fala();
  }

  fala() {
    for (const [k, q] of this.#quadros) q.el.classList.toggle('fala', this.E.voz.falando.has(k === this.E.voz.sid ? 'eu' : k));
  }

  #quadro(k, classe) {
    let q = this.#quadros.get(k);
    if (q) return q;
    q = { video: h('video', { autoplay: true, playsInline: true }), centro: h('div', { classe: 'centro' }), pe: h('div', { classe: 'pe' }), topo: h('div', { classe: 'topo' }) };
    q.el = h('div', { classe: 'quadro ' + classe, ondblclick: e => { if (!e.target.closest('button, input')) this.#cheia(q); }, onclick: e => {
      if (e.target.closest('button, input') || !q.video.srcObject) return;
      this.foco = this.foco === k ? null : k; this.desenhar();
    } }, q.video, q.centro, q.topo, q.pe);
    this.#quadros.set(k, q);
    this.grade.append(q.el);
    return q;
  }

  #fluxo(q, f) { if (q.video.srcObject !== f) { q.video.srcObject = f; if (f) q.video.play().catch(() => {}); } q.el.classList.toggle('com-video', !!f); }

  #pessoa(v, p, eu, par) {
    const q = this.#quadro(v.sid, 'pessoa');
    const f = v.camera ? eu ? this.E.voz.locais.camera : par?.fluxo('camera') : null;
    this.#fluxo(q, f ?? null);
    q.video.muted = true;
    q.el.classList.toggle('espelho', eu && !!f);
    q.centro.replaceChildren(avatar(p, 'grande'));
    const e = eu ? 'connected' : par?.pc.connectionState;
    const ruim = e === 'failed' ? 'Sem conexão direta' : e === 'connected' ? '' : e === 'disconnected' ? 'Reconectando...' : 'Conectando...';
    q.topo.replaceChildren(!ruim ? '' : h('span', { classe: 'etiqueta' + (e === 'failed' ? ' ruim' : '') }, ruim));
    q.pe.replaceChildren(h('span', { classe: 'etiqueta' }, v.surdo ? icone('foneOff') : v.mudo || v.semSom ? icone('micOff') : '', (eu ? p.nome + ' (você)' : p.nome) + this.E.silencio(v)),
      eu ? '' : botaoIcone('som', 'Volume de ' + p.nome, e2 => this.volume(e2.currentTarget, p)));
  }

  volume(perto, p) {
    const k = 'volume.' + p.id;
    const barra = h('input', { type: 'range', min: 0, max: 100, value: Math.round(guarda.ler(k, 1) * 100), 'aria-label': 'Volume de ' + p.nome, oninput: () => { guarda.por(k, barra.value / 100); n.textContent = barra.value + '%'; this.E.voz.reaplicar(); } });
    const n = h('output', {}, barra.value + '%');
    menu(perto, [h('div', { classe: 'volume' }, h('b', {}, p.nome), h('div', {}, barra, n))]);
  }

  #medidas(v) {
    const q = this.#quadros.get(v.sid + ':tela'), { voz } = this.E;
    if (!q?.medida) return;
    const t = v.sid === voz.sid ? medida(voz.comoVai(), true) : q.video.srcObject ? medida(voz.pares.get(v.sid)?.vista) : '';
    if (q.medida.textContent !== t) q.medida.textContent = t;
    q.medida.hidden = !t;
  }

  #tela(v, p, eu, par) {
    const k = v.sid + ':tela', q = this.#quadro(k, 'tela'), { voz } = this.E;
    const f = eu ? voz.previa : par?.assisto ? par.fluxo('tela') : null;
    const tinha = !!q.video.srcObject;
    this.#fluxo(q, f ?? null);
    q.video.muted = eu || voz.surdo;
    const s = guarda.ler('saida', '');
    if (q.video.setSinkId && q.video.sinkId !== s) q.video.setSinkId(s).catch(() => {});
    if (!eu && f && !tinha) { this.foco = k; q.video.volume = guarda.ler('volume.tela', 1); }
    q.medida ??= h('span', { classe: 'etiqueta' });
    this.#medidas(v);
    const estado = eu ? 'minha' : f ? 'vendo' : voz.querVer.has(p.id) ? 'abrindo' : 'convite';
    const plateia = voz.plateia();
    const marca = estado + plateia;
    if (q.marca === marca) return; // não recria botões debaixo do mouse
    q.marca = marca;
    q.centro.replaceChildren(...(estado === 'convite' ? [avatar(p), h('p', {}, h('b', {}, p.nome), ' está mostrando a tela'), h('button', { type: 'button', classe: 'botao cheio', onclick: () => voz.assistir(p.id, true) }, 'Assistir')]
      : estado === 'abrindo' ? [h('p', {}, 'Abrindo a tela de ', h('b', {}, p.nome), '...')] : []));
    q.topo.replaceChildren(h('span', { classe: 'etiqueta ao-vivo' }, estado === 'minha' ? `Sua tela, ${plateia === 1 ? '1 pessoa vendo' : plateia + ' pessoas vendo'}` : 'Tela de ' + p.nome), q.medida);
    const barra = h('input', { type: 'range', min: 0, max: 100, value: Math.round(q.video.volume * 100), 'aria-label': 'Volume da tela', oninput: () => { q.video.volume = barra.value / 100; guarda.por('volume.tela', q.video.volume); } });
    q.pe.replaceChildren(...(estado === 'vendo' ? [icone('som'), barra, h('span', { classe: 'vao' }),
      document.pictureInPictureEnabled && botaoIcone('janelinha', 'Janelinha por cima de tudo', () => (document.pictureInPictureElement === q.video ? document.exitPictureInPicture() : q.video.requestPictureInPicture()).catch(() => aviso('Este navegador não deixou abrir a janelinha.', true))),
      botaoIcone('cheia', 'Tela cheia', () => this.#cheia(q)),
      botaoIcone('fechar', 'Parar de assistir', () => { if (this.foco === k) this.foco = null; voz.assistir(p.id, false); })].filter(Boolean)
      : estado === 'minha' ? [h('span', { classe: 'etiqueta' }, 'Prévia leve. Os outros recebem a tela inteira.'), h('span', { classe: 'vao' }), h('button', { type: 'button', classe: 'botao perigo', onclick: () => voz.pararTela() }, 'Parar de mostrar')] : []));
  }

  #cheia(q) {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (q.el.requestFullscreen) q.el.requestFullscreen().catch(() => {});
    else q.video.webkitEnterFullscreen?.(); // iPhone
  }
}
