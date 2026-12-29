// Concordo: monta a tela e liga as partes.
import { h, icone, botaoIcone, avatar, guarda, aviso, janela, perguntar, confirmar, menu, copiar } from './base.js';
import { Rede } from './rede.js';
import { Voz, QUALIDADES } from './voz.js';
import { Conversa } from './conversa.js';
import { Palco } from './palco.js';
import { FILTROS } from './ruido.js';
import { provar, fraca, sortear } from './conta.js';
import { anota, baixar as baixarRegistro } from './diario.js';
import { secaoTemas } from './temas.js';
import { porTitulo } from './janela.js';

const app = document.getElementById('app');
const E = { eu: null, sid: null, grupo: 'Concordo', canais: [], pessoas: new Map(), voz_: [], ultimas: {}, lidas: guarda.ler('lidas', {}), vista: 'conversa', lateral: innerWidth > 1100, maxArquivo: 50 << 20 };

// O convite chega depois do #, que não vai para o servidor nem para registros.
const link = new URLSearchParams(location.hash.slice(1));
const acesso = { convite: link.get('convite') ?? guarda.ler('convite', ''), chave: link.get('chave') ?? '', passe: link.get('passe') ?? '', nome: '', cor: 0, souEu: false, modo: '', prova: '' };
// A chave do dono e o passe do programa saem da barra de endereço. O convite fica, para o link copiado dali funcionar.
if (link.has('chave') || link.has('passe')) history.replaceState(null, '', location.pathname);
if (link.has('janela')) sessionStorage.setItem('resenha.janela', '1'); // a janela é do programa (janela.js)
// No programa dos amigos, este pedido fica aberto para ele saber quando a janela fechou.
if (link.has('app')) sessionStorage.setItem('resenha.app', '1');
if (sessionStorage.getItem('resenha.app')) fetch('app/vivo').catch(() => {});

// Um número sorteado por aparelho, para o dono poder barrar quem removeu.
if (!guarda.ler('aparelho')) guarda.por('aparelho', [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join(''));

const rede = E.rede = new Rede(() => ({ ...acesso, token: guarda.ler('token', ''), aparelho: guarda.ler('aparelho', '') }));
const voz = E.voz = new Voz(rede);
voz.nomeDe = id => E.pessoas.get(id)?.nome;

// silencio diz, ao lado do nome, que a pessoa está há um tempo sem falar.
E.silencio = v => {
  if (v.semSom) return ', microfone sem som';
  const min = Math.floor(voz.calado(v.sid === voz.sid ? 'eu' : v.sid) / 60000);
  return min < 3 || v.canal !== voz.canal ? '' : min < 60 ? `, calado há ${min} min` : `, calado há ${Math.floor(min / 60)} h`;
};
const conversa = new Conversa(E), palco = new Palco(E);

// ---- Sons curtos, feitos na hora ----

let tons;
function tocar(...notas) {
  if (!guarda.ler('sons', true)) return;
  try {
    tons ??= new AudioContext();
    if (tons.state !== 'running') { tons.resume(); if (tons.state !== 'running') return; }
    notas.forEach((f, i) => {
      const o = tons.createOscillator(), g = tons.createGain(), t = tons.currentTime + i * 0.09;
      o.frequency.value = f; o.type = 'sine';
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.06, t + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      o.connect(g).connect(tons.destination); o.start(t); o.stop(t + 0.25);
    });
  } catch { /* sem som, sem problema */ }
}

// ---- Entrada ----

const el = {};
let montada = false;

function esquecerConvite() {
  acesso.convite = '';
  guarda.tirar('convite');
  history.replaceState(null, '', location.pathname);
}

const RECUSAS = {
  convite: 'Esse convite não vale mais. Peça o link ou o programa novo para quem abriu a sala.',
  ocupado: 'Já tem alguém na sala com esse nome. Escolha outro.', cheia: 'A sala chegou ao limite de pessoas.',
  removido: 'Você foi removido desta sala. Fale com quem abriu.', nome: 'Escreva seu nome.',
  senha: 'Nome ou senha errados. Se esqueceu, peça uma senha nova para o dono da sala.',
  espera: 'Muitas senhas erradas. Espere alguns minutos e tente de novo.',
  temconta: 'Esse nome já tem conta. Se é você, use Já tenho conta. Se não, escolha outro nome.', fraca: 'Escolha outra senha.',
  senhaMudou: 'A senha desta conta mudou. Entre com a nova.', muitos: 'Muita gente nova ao mesmo tempo. Tente de novo em um minuto.',
};

// campoSenha é um campo de senha com botão para conferir o que foi digitado.
function campoSenha(id, nova) {
  const campo = h('input', { type: 'password', id, required: true, maxLength: 200, autocomplete: nova ? 'new-password' : 'current-password' });
  const ver = h('button', { type: 'button', classe: 'ver', 'aria-label': 'Mostrar a senha', onclick: () => { const v = campo.type === 'password'; campo.type = v ? 'text' : 'password'; ver.textContent = v ? 'Esconder' : 'Mostrar'; ver.setAttribute('aria-label', v ? 'Esconder a senha' : 'Mostrar a senha'); campo.focus(); } }, 'Mostrar');
  return { campo, el: h('div', { classe: 'senha' }, campo, ver) };
}

// paleta são as oito cores para a pessoa escolher a sua.
const paleta = (atual, ao) => h('div', { classe: 'cores', role: 'radiogroup', 'aria-label': 'Sua cor' }, Array.from({ length: 8 }, (_, i) =>
  h('label', {}, h('input', { type: 'radio', name: 'cor', value: i, checked: i === atual, onchange: () => ao(i) }), h('span', { classe: 'bola cor' + i }))));

async function telaEntrada(motivo = '', modo = '') {
  const { livre, sal } = await fetch('entrada').then(r => r.json()).catch(() => ({ livre: false, sal: '' }));
  E.sal = sal;
  const temAcesso = !!(livre || acesso.convite || acesso.chave || acesso.passe);
  // O dono entra com a chave do programa dele; os outros criam a conta uma vez só.
  modo = acesso.chave ? 'dono' : modo || acesso.modo || (guarda.ler('temConta') || !temAcesso ? 'conta' : 'criar');
  acesso.modo = '';
  let cor = guarda.ler('cor', Math.floor(Math.random() * 8)), erro = RECUSAS[motivo] ?? '';
  const nome = h('input', { type: 'text', id: 'nome', maxLength: 24, required: true, value: acesso.nome || guarda.ler('nome', ''), autocomplete: 'username', spellcheck: 'false' });
  const convite = h('input', { type: 'text', id: 'convite', autocomplete: 'off', required: true, placeholder: 'Cole o link ou o código' });
  const senha = campoSenha('senha', modo === 'criar');
  const recado = h('p', { classe: 'erro', role: 'alert', hidden: !erro }, erro), dizer = t => { recado.textContent = t; recado.hidden = !t; };
  const enviar = h('button', { type: 'submit', classe: 'botao cheio' }, { criar: 'Criar conta e entrar', conta: 'Entrar', dono: 'Entrar' }[modo]);
  const lerConvite = () => { if (!temAcesso) acesso.convite = (convite.value.match(/convite=(\w+)/)?.[1] ?? convite.value).trim(); };
  const f = h('form', { classe: 'entrada', onsubmit: async e => {
    e.preventDefault();
    acesso.nome = nome.value.trim(); acesso.cor = cor; acesso.souEu = false; acesso.modo = modo === 'dono' ? '' : modo;
    if (modo === 'criar') { const r = fraca(senha.campo.value, acesso.nome); if (r) { dizer(r); senha.campo.focus(); return; } lerConvite(); }
    dizer('');
    enviar.disabled = true;
    acesso.prova = modo === 'dono' ? '' : await provar(senha.campo.value, sal);
    guarda.por('nome', acesso.nome); guarda.por('cor', cor); if (acesso.modo) guarda.tirar('token');
    rede.ligar();
  } },
  h('img', { src: 'icone.svg', alt: '', width: 56, height: 56 }),
  h('h1', {}, { criar: 'Chegou no Concordo', conta: 'Entrar na sua conta', dono: 'Sua sala está pronta' }[modo]),
  modo === 'dono' ? h('p', {}, 'Escolha como seus amigos vão ver você.') : h('div', { classe: 'abas', role: 'group', 'aria-label': 'Como entrar' },
    ['criar', 'conta'].map(m => h('button', { type: 'button', 'aria-pressed': String(m === modo), onclick: () => { if (m !== modo) { acesso.nome = nome.value.trim(); telaEntrada('', m); } } }, m === 'criar' ? 'Criar conta' : 'Já tenho conta'))),
  recado,
  modo === 'criar' && !temAcesso && [h('label', { for: 'convite' }, 'Convite'), convite],
  h('label', { for: 'nome' }, 'Seu nome'), nome,
  modo !== 'dono' && [h('label', { for: 'senha' }, 'Senha'), senha.el],
  modo === 'criar' && h('small', { classe: 'dica' }, 'Só desta vez. Depois é abrir e já estar dentro; a senha serve para entrar em outro PC ou no celular.'),
  modo !== 'conta' && [h('span', { classe: 'rotulo' }, 'Sua cor'), paleta(cor, i => { cor = i; })],
  enviar,
  modo !== 'dono' && temAcesso && h('button', { type: 'button', classe: 'solto', onclick: () => { Object.assign(acesso, { nome: '', modo: '', prova: '', cor }); guarda.tirar('token'); rede.ligar(); } }, 'Entrar como convidado, sem conta'));
  montada = false; // depois de entrar, a sala é montada de novo
  app.replaceChildren(h('main', { classe: 'porta' }, f));
  (modo === 'criar' && !temAcesso ? convite : nome.value && modo !== 'dono' ? senha.campo : nome).focus();
}

rede.ao('recusado', async ({ motivo }) => {
  const modo = acesso.modo;
  voz.sair(false);
  if (motivo === 'senhaMudou') guarda.tirar('token');
  if (motivo === 'repetido') {
    if (await confirmar(`${acesso.nome} já esteve aqui`, 'Se é você, pode voltar com o mesmo nome. Se não é, escolha outro.', 'Sou eu')) { acesso.souEu = true; rede.ligar(); } else telaEntrada('', modo);
    return;
  }
  if (motivo === 'convite') { esquecerConvite(); acesso.chave = acesso.passe = ''; guarda.tirar('token'); }
  if (motivo === 'removido') guarda.tirar('temConta'); // a conta foi apagada; se o dono perdoar, cria outra
  telaEntrada(motivo === 'nome' && !acesso.nome ? '' : motivo, motivo === 'removido' ? '' : modo);
});
rede.ao('removido', () => { voz.sair(false); guarda.tirar('token'); guarda.tirar('temConta'); esquecerConvite(); telaEntrada('removido'); });

// ---- Sala ----

let demora;
rede.ao('ola', d => {
  if (acesso.modo) guarda.por('temConta', true);
  acesso.modo = acesso.prova = '';
  if (d.token) { guarda.por('token', d.token); guarda.por('convite', acesso.convite); }
  Object.assign(E, { eu: d.eu, sid: d.sid, ultimas: d.ultimas, convite: d.convite, maxArquivo: d.maxArquivo, endereco: d.endereco });
  if (!montada) montar(); else conversa.recomecar();
  clearTimeout(demora); demora = null;
  el.queda.hidden = true;
  voz.voltar(d.sid, d.ice);
});
rede.ao('caiu', () => { demora ??= setTimeout(() => { if (montada && !rede.ligada) el.queda.hidden = false; }, 3000); });
rede.ao('convite', d => { E.convite = d.convite; });
rede.ao('endereco', d => { E.endereco = d.endereco; });
rede.ao('aviso', d => aviso(d.texto, true));
rede.ao('conta', d => { E.respostaConta?.(d.erro ?? ''); });
rede.ao('conta.saiu', () => { voz.sair(); guarda.tirar('token'); rede.parar(); location.reload(); });
rede.ao('registro', d => baixarRegistro(d.linhas));
rede.ao('voz.assumida', () => { voz.sair(false); aviso('Sua voz passou para outra janela.'); });
rede.ao('sinal', d => voz.sinal(d));
rede.ao('historico', d => conversa.chegouHistorico(d));
rede.ao('digitando', d => conversa.alguemDigita(d));
rede.ao('apagada', d => conversa.apagada(d));

rede.ao('sala', d => {
  const antes = new Set(E.voz_.filter(v => v.canal === voz.canal).map(v => v.sid));
  const cara = ps => JSON.stringify(ps.map(p => [p.id, p.nome, p.cor, p.foto])), mudouCara = cara(d.pessoas) !== cara([...E.pessoas.values()]);
  Object.assign(E, { livre: d.livre, barrados: d.barrados, grupo: d.grupo, canais: d.canais, voz_: d.voz, pessoas: new Map(d.pessoas.map(p => [p.id, p])) });
  voz.sincronizar(d.voz);
  if (voz.canal && antes.size) {
    const depois = new Set(E.voz_.filter(v => v.canal === voz.canal).map(v => v.sid));
    if ([...depois].some(s => !antes.has(s) && s !== E.sid)) tocar(440, 660);
    else if ([...antes].some(s => !depois.has(s) && s !== E.sid)) tocar(520, 390);
  }
  if (!E.canais.some(c => c.id === conversa.canal && !c.voz)) {
    const g = guarda.ler('canal');
    irPara((E.canais.find(c => c.id === g && !c.voz) ?? E.canais.find(c => !c.voz)).id, E.vista === 'conversa');
  }
  if (mudouCara) conversa.redesenhar();
  E.aoMudarFoto?.();
  desenhar();
});

rede.ao('mensagem', d => {
  E.ultimas[d.canal] = d.mensagem.id;
  conversa.chegou(d);
  const vendo = document.hasFocus() && d.canal === conversa.canal && conversaVisivel();
  if (vendo || d.mensagem.de === E.eu) marcarLida(d.canal);
  else {
    tocar(660);
    if (guarda.ler('notificar', false) && window.Notification?.permission === 'granted' && !document.hasFocus()) {
      const c = E.canais.find(x => x.id === d.canal);
      const n = new Notification(`${d.mensagem.nome} em ${c?.nome ?? E.grupo}`, { body: d.mensagem.texto || 'Mandou um arquivo', tag: d.canal, icon: 'icone-512.png', silent: true });
      n.onclick = () => { focus(); irPara(d.canal, true); n.close(); };
    }
  }
  desenharCanais();
});

const conversaVisivel = () => E.vista === 'conversa' || E.lateral;
function marcarLida(canal) { if (E.ultimas[canal]) { E.lidas[canal] = E.ultimas[canal]; guarda.por('lidas', E.lidas); } }
const naoLida = c => (E.ultimas[c.id] ?? 0) > (E.lidas[c.id] ?? 0);
addEventListener('focus', () => { if (montada && conversaVisivel()) { marcarLida(conversa.canal); desenharCanais(); } });

function irPara(canal, mostrar) {
  if (mostrar) { E.vista = 'conversa'; el.app.classList.remove('gaveta'); }
  if (canal !== conversa.canal) { conversa.abrir(canal); guarda.por('canal', canal); }
  if (document.hasFocus()) marcarLida(canal);
  desenhar();
}

async function entrarNaVoz(canal) {
  E.vista = 'palco';
  el.app.classList.remove('gaveta');
  if (voz.canal !== canal) {
    if (!navigator.mediaDevices) { aviso('Este endereço não permite usar o microfone. Abra pelo link https.', true); return; }
    const p = voz.entrar(canal);
    desenhar();
    await p;
    tocar(440, 660);
  }
  desenhar();
}

function sairDaVoz() { voz.sair(); E.vista = 'conversa'; tocar(520, 390); desenhar(); }

function montar() {
  montada = true;
  el.canais = h('nav', { classe: 'canais', 'aria-label': 'Canais' });
  el.voz = h('div', { classe: 'painel-voz', hidden: true });
  el.eu = h('div', { classe: 'eu' });
  el.grupo = h('button', { type: 'button', classe: 'grupo', 'aria-haspopup': 'menu', onclick: e => menuGrupo(e.currentTarget) });
  el.titulo = h('h1');
  el.acoes = h('div', { classe: 'acoes-topo' });
  el.centro = h('div', { classe: 'centro-tela' });
  el.lateral = h('aside', { classe: 'lateral' });
  el.pedido = h('div', { classe: 'pedido', hidden: true });
  el.queda = h('p', { classe: 'queda', role: 'status', hidden: true }, 'Sem ligação com a sala. Tentando de novo; quem já está na voz continua se ouvindo.');
  el.app = h('div', { classe: 'sala' },
    h('div', { classe: 'barra' }, el.grupo, el.canais, el.pedido, el.voz, el.eu),
    h('button', { type: 'button', classe: 'sombra', 'aria-label': 'Fechar menu', onclick: () => el.app.classList.remove('gaveta') }),
    h('main', { classe: 'principal' }, h('header', { classe: 'topo-tela' }, botaoIcone('menu', 'Abrir canais', () => el.app.classList.toggle('gaveta'), 'so-celular'), el.titulo, el.acoes), el.queda, el.centro),
    el.lateral);
  app.replaceChildren(el.app);
}

function desenhar() {
  if (!montada || !E.canais.length) return;
  if (E.vista === 'palco' && !voz.canal) E.vista = 'conversa';
  el.grupo.replaceChildren(h('b', {}, E.grupo), icone('menu'));
  desenharCanais(); desenharVoz(); desenharEu(); desenharTopo();

  const palcoAberto = E.vista === 'palco';
  const quer = palcoAberto ? palco.el : conversa.el;
  if (el.centro.firstChild !== quer) el.centro.replaceChildren(quer);
  el.app.classList.toggle('com-lateral', E.lateral);
  if (!E.lateral) el.lateral.replaceChildren();
  else if (palcoAberto) { if (el.lateral.firstChild !== conversa.el) { el.lateral.replaceChildren(conversa.el); conversa.descer(); } }
  else desenharPessoas();
  if (palcoAberto) palco.desenhar();
}

function desenharTopo() {
  const palcoAberto = E.vista === 'palco', c = E.canais.find(x => x.id === (palcoAberto ? voz.canal : conversa.canal));
  el.titulo.replaceChildren(icone(palcoAberto ? 'som' : 'hash'), c?.nome ?? '');
  porTitulo((E.canais.some(x => !x.voz && naoLida(x)) ? '● ' : '') + (c ? c.nome + ' | ' : '') + E.grupo);
  el.acoes.replaceChildren(
    h('button', { type: 'button', classe: 'botao', onclick: convidar }, icone('link'), h('span', {}, 'Convidar')),
    botaoIcone(palcoAberto ? 'conversa' : 'pessoas', palcoAberto ? 'Conversa ao lado' : 'Pessoas', () => { E.lateral = !E.lateral; desenhar(); if (E.lateral) marcarLida(conversa.canal); }, E.lateral ? 'ligado' : ''));
}

function desenharCanais() {
  const dono = E.pessoas.get(E.eu)?.dono;
  const secao = (nome, comVoz) => h('div', { classe: 'secao' }, h('h2', {}, nome), botaoIcone('mais', comVoz ? 'Criar canal de voz' : 'Criar canal de conversa', () => criarCanal(comVoz)));
  const linha = (c, corpo, classe, acao) => h('div', { classe: 'canal ' + classe }, h('button', { type: 'button', onclick: acao, 'aria-current': classe.includes('aberto') ? 'true' : null }, corpo),
    dono && botaoIcone('config', 'Opções de ' + c.nome, e => menuCanal(e.currentTarget, c)));
  const itens = [secao('Conversa', false)];
  for (const c of E.canais.filter(c => !c.voz)) itens.push(linha(c, [icone('hash'), h('span', {}, c.nome)], (E.vista === 'conversa' && c.id === conversa.canal ? 'aberto ' : '') + (naoLida(c) ? 'nova' : ''), () => irPara(c.id, true)));
  itens.push(secao('Voz', true));
  for (const c of E.canais.filter(c => c.voz)) {
    itens.push(linha(c, [icone('som'), h('span', {}, c.nome)], c.id === voz.canal ? 'aberto' : '', () => entrarNaVoz(c.id)));
    const gente = E.voz_.filter(v => v.canal === c.id);
    if (gente.length) itens.push(h('ul', { classe: 'gente' }, gente.map(v => {
      const p = E.pessoas.get(v.pessoa);
      return p && h('li', { 'data-sid': v.sid }, avatar(p, 'mini'), h('span', {}, p.nome, h('small', {}, E.silencio(v).slice(2))),
        v.tela && h('span', { classe: 'selo' }, 'Tela'), v.camera && icone('camera'), v.surdo ? icone('foneOff') : v.mudo || v.semSom ? icone('micOff') : '');
    })));
  }
  const y = el.canais.scrollTop;
  el.canais.replaceChildren(...itens);
  el.canais.scrollTop = y;
  marcarFala();
}

function marcarFala() {
  for (const li of el.canais.querySelectorAll('li[data-sid]')) li.classList.toggle('fala', voz.falando.has(li.dataset.sid === E.sid ? 'eu' : li.dataset.sid));
}

function desenharVoz() {
  el.voz.hidden = !voz.canal;
  if (!voz.canal) { el.voz.replaceChildren(); return; }
  const pares = voz.presentes(), ms = pares.map(p => p.ms).filter(x => x != null);
  const falhou = pares.filter(p => p.pc.connectionState === 'failed').length, ligando = pares.filter(p => p.pc.connectionState !== 'connected').length;
  const estado = falhou ? 'Sem conexão com alguém' : ligando ? 'Conectando...' : pares.length ? 'Voz conectada' : 'Esperando alguém entrar';
  el.voz.replaceChildren(
    h('div', { classe: 'estado' + (falhou ? ' ruim' : ligando ? ' meio' : '') }, h('b', {}, estado), h('small', {}, E.canais.find(c => c.id === voz.canal)?.nome ?? '', ms.length ? ` · ${Math.max(...ms)} ms` : '')),
    h('div', { classe: 'controles' },
      controle(voz.locais.camera ? 'camera' : 'cameraOff', 'Câmera', voz.locais.camera ? 'Desligar câmera' : 'Ligar câmera', () => voz.ligarCamera(), voz.locais.camera ? 'ligado' : ''),
      navigator.mediaDevices?.getDisplayMedia && controle(voz.locais.tela ? 'telaParar' : 'tela', 'Tela', voz.locais.tela ? 'Parar de mostrar a tela' : 'Mostrar a tela', () => voz.locais.tela ? voz.pararTela() : escolherTela(), voz.locais.tela ? 'ligado' : ''),
      controle('sair', 'Sair', 'Sair da voz', sairDaVoz, 'perigo')));
}

function controle(ic, nome, dica, acao, classe) {
  const b = botaoIcone(ic, dica, acao, classe);
  b.append(h('span', {}, nome));
  return b;
}

function desenharEu() {
  const p = E.pessoas.get(E.eu);
  if (!p) return;
  // Quem ainda não tem conta perde o nome se trocar de aparelho.
  const pede = !p.conta && !guarda.ler('semConta', false);
  if (el.pedido.hidden === pede) {
    el.pedido.hidden = !pede;
    el.pedido.replaceChildren(h('p', {}, p.visita ? 'Você entrou como convidado.' : 'Crie uma senha para entrar em outro PC ou no celular.'),
      h('button', { type: 'button', classe: 'botao', onclick: janelaConta }, p.visita ? 'Criar conta' : 'Criar senha'), botaoIcone('fechar', 'Agora não', () => { guarda.por('semConta', true); el.pedido.hidden = true; }));
  }
  const mudo = voz.mudo || voz.surdo || voz.semMicrofone && voz.canal;
  el.eu.replaceChildren(avatar(p), h('b', {}, p.nome),
    botaoIcone(mudo ? 'micOff' : 'mic', voz.mudo || voz.surdo ? 'Abrir microfone (Ctrl+M)' : 'Fechar microfone (Ctrl+M)', trocarMudo, mudo ? 'cortado' : ''),
    botaoIcone(voz.surdo ? 'foneOff' : 'fone', voz.surdo ? 'Voltar a ouvir' : 'Parar de ouvir', () => { voz.ensurdecer(!voz.surdo); tocar(voz.surdo ? 330 : 495); desenhar(); }, voz.surdo ? 'cortado' : ''),
    botaoIcone('config', 'Ajustes', ajustes));
}

function trocarMudo() {
  if (voz.canal && voz.semMicrofone) { voz.abrirMic(); return; }
  voz.mudar(!(voz.mudo || voz.surdo));
  tocar(voz.mudo ? 330 : 495);
  desenhar();
}

function desenharPessoas() {
  const ps = [...E.pessoas.values()].sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR')), dono = E.pessoas.get(E.eu)?.dono;
  const grupo = (nome, lista) => lista.length ? [h('h2', {}, `${nome} (${lista.length})`), h('ul', {}, lista.map(p => h('li', { classe: p.online ? '' : 'fora' }, avatar(p), h('span', {}, p.nome), p.dono && h('span', { classe: 'dono', title: 'Dono da sala' }, icone('coroa')),
    dono && !p.dono && p.conta && botaoIcone('chave', 'Senha nova para ' + p.nome, () => senhaPara(p)),
    dono && !p.dono && botaoIcone('fechar', 'Remover ' + p.nome, async () => { if (await confirmar(`Remover ${p.nome}?`, 'A pessoa sai na hora e o aparelho dela fica barrado. O link muda e passa a exigir convite. Se ela insistir, troque a chave do grupo.', 'Remover')) rede.mandar('pessoa.remover', { pessoa: p.id }); })))) ] : [];
  el.lateral.replaceChildren(h('div', { classe: 'pessoas' }, grupo('Na sala', ps.filter(p => p.online)), grupo('Fora', ps.filter(p => !p.online))));
}

// ---- Conta e foto ----

const lerSal = async () => E.sal ||= (await fetch('entrada').then(r => r.json()).catch(() => ({}))).sal;

function janelaConta() {
  const eu = E.pessoas.get(E.eu), recado = h('p', { classe: 'erro', role: 'alert', hidden: true }), dizer = t => { recado.textContent = t; recado.hidden = !t; };
  const nome = eu.visita && h('input', { type: 'text', id: 'conta-nome', maxLength: 24, required: true, autocomplete: 'username' });
  const atual = eu.conta && campoSenha('conta-atual', false), nova = campoSenha('conta-nova', true);
  const titulo = eu.conta ? 'Trocar a senha' : eu.visita ? 'Criar conta' : 'Criar senha', enviar = h('button', { type: 'submit', classe: 'botao cheio' }, titulo);
  const f = h('form', { onsubmit: async e => {
    e.preventDefault();
    const quem = nome ? nome.value.trim() : eu.nome, r = fraca(nova.campo.value, quem);
    if (r) { dizer(r); return; }
    enviar.disabled = true; dizer('');
    if (!await lerSal()) { enviar.disabled = false; dizer('Sem ligação com a sala. Tente de novo.'); return; }
    E.respostaConta = erro => {
      E.respostaConta = null; enviar.disabled = false;
      if (erro) { dizer(erro === 'senha' ? 'A senha atual está errada.' : RECUSAS[erro] ?? erro); return; }
      guarda.por('temConta', true); guarda.por('nome', quem); j.fechar(); aviso(eu.conta ? 'Senha trocada. Seus outros aparelhos vão pedir a nova.' : 'Pronto. Agora você entra em qualquer aparelho com seu nome e senha.');
    };
    if (!rede.mandar('conta.senha', { nome: quem, prova: await provar(nova.campo.value, E.sal), provaAtual: atual ? await provar(atual.campo.value, E.sal) : '' })) E.respostaConta('Sem ligação com a sala. Tente de novo.');
  } }, recado, nome && [h('label', { for: 'conta-nome' }, 'Seu nome'), nome], atual && [h('label', { for: 'conta-atual' }, 'Senha atual'), atual.el],
  h('label', { for: 'conta-nova' }, eu.conta ? 'Senha nova' : 'Senha'), nova.el, h('div', { classe: 'acoes' }, enviar));
  const j = janela(titulo, f, { classe: 'pequena', aoFechar: () => { E.respostaConta = null; } });
  f.querySelector('input').focus();
}

async function senhaPara(p) {
  if (!await confirmar(`Senha nova para ${p.nome}?`, 'A senha antiga para de funcionar e os aparelhos dessa pessoa vão pedir a nova. Use quando ela esquecer.', 'Criar senha')) return;
  const senha = sortear();
  if (!await lerSal() || !rede.mandar('conta.nova', { pessoa: p.id, prova: await provar(senha, E.sal) })) { aviso('Sem ligação com a sala. Tente de novo.', true); return; }
  janela('Senha nova', [h('p', {}, `Mande para ${p.nome} e peça para trocar nos Ajustes. Esta senha não aparece de novo.`), h('output', { classe: 'provisoria' }, senha)],
    { classe: 'pequena', rodape: [h('button', { type: 'button', classe: 'botao cheio', onclick: () => copiar(senha, 'Senha copiada.') }, 'Copiar')] });
}

// recortar deixa a foto quadrada e leve, do tamanho que aparece na tela.
async function recortar(arquivo) {
  const img = await createImageBitmap(arquivo), l = Math.min(img.width, img.height), t = Object.assign(document.createElement('canvas'), { width: 320, height: 320 });
  t.getContext('2d').drawImage(img, (img.width - l) / 2, (img.height - l) / 2, l, l, 0, 0, 320, 320);
  img.close();
  return new Promise((ok, nao) => t.toBlob(b => b ? ok(b) : nao(new Error('imagem')), 'image/webp', 0.85));
}

async function trocarFoto(arquivo) {
  const eu = E.pessoas.get(E.eu);
  try {
    const r = await fetch('enviar?nome=foto.webp', { method: 'POST', headers: { 'X-Token': guarda.ler('token', '') }, body: await recortar(arquivo) });
    if (!r.ok) throw new Error(await r.text());
    rede.mandar('perfil', { nome: eu.nome, cor: eu.cor, foto: (await r.json()).id });
  } catch (e) { aviso(e.name === 'InvalidStateError' || e.message === 'imagem' ? 'Esse arquivo não é uma imagem que dá para usar.' : 'Não deu para trocar a foto. Tente de novo.', true); }
}

// ---- Menus e janelas ----

function convidar() {
  const base = E.endereco || (/^(localhost|127\.|\[::1\])/.test(location.hostname) ? '' : location.origin);
  if (!base) { aviso('O link ainda não está pronto. Veja a janela do programa Concordo, no seu PC.', true); return; }
  copiar(E.livre ? base : `${base}/#convite=${E.convite ?? guarda.ler('convite', '')}`, 'Link copiado. Mande para seus amigos.');
}

function menuGrupo(perto) {
  const dono = E.pessoas.get(E.eu)?.dono;
  menu(perto, [
    { nome: 'Copiar convite', icone: 'link', acao: convidar },
    dono && { nome: 'Mudar o nome do grupo', icone: 'lapis', acao: async () => { const n = await perguntar('Nome do grupo', { rotulo: 'Como o grupo se chama', valor: E.grupo }); if (n) rede.mandar('grupo.renomear', { nome: n }); } },
    dono && { nome: E.livre ? 'Exigir convite para entrar' : 'Deixar entrar sem convite', icone: 'pessoas', acao: async () => {
      if (E.livre) { rede.mandar('entrada', { livre: false }); aviso('Agora só entra quem tem o link com convite. Copie o link de novo.'); }
      else if (await confirmar('Deixar entrar sem convite?', 'Quem abrir o endereço da sala entra direto e vê as mensagens e os arquivos.', 'Deixar entrar')) rede.mandar('entrada', { livre: true });
    } },
    dono && { nome: 'Trocar a chave do grupo', icone: 'fechar', acao: async () => { if (await confirmar('Trocar a chave do grupo?', 'O link com convite e o programa dos amigos que você já mandou param de funcionar. Você vai precisar criar e mandar o programa de novo.', 'Trocar')) { rede.mandar('convite.novo'); aviso('Chave trocada. Crie o programa dos amigos de novo.'); } } },
    dono && E.barrados > 0 && { nome: 'Perdoar quem foi removido', icone: 'certo', acao: async () => { if (await confirmar('Perdoar quem foi removido?', 'Todos os removidos poderão entrar de novo.', 'Perdoar')) rede.mandar('perdoar'); } },
    { nome: 'Ajustes', icone: 'config', acao: ajustes },
  ]);
}

function menuCanal(perto, c) {
  menu(perto, [
    { nome: 'Mudar o nome', icone: 'lapis', acao: async () => { const n = await perguntar('Nome do canal', { rotulo: 'Nome', valor: c.nome }); if (n) rede.mandar('canal.renomear', { canal: c.id, nome: n }); } },
    { nome: 'Apagar canal', icone: 'lixo', perigo: true, acao: async () => { if (await confirmar(`Apagar ${c.nome}?`, c.voz ? 'Quem estiver nele sai da voz.' : 'As mensagens e os arquivos dele somem para todo mundo.', 'Apagar')) rede.mandar('canal.apagar', { canal: c.id }); } },
  ]);
}

async function criarCanal(comVoz) {
  const nome = await perguntar(comVoz ? 'Novo canal de voz' : 'Novo canal de conversa', { rotulo: 'Nome do canal', ok: 'Criar' });
  if (nome) rede.mandar('canal.criar', { nome, voz: comVoz });
}

function escolherTela() {
  const som = h('input', { type: 'checkbox', checked: guarda.ler('telaSom', true) });
  const ops = Object.entries(QUALIDADES).map(([k, q]) => h('label', { classe: 'escolha' }, h('input', { type: 'radio', name: 'q', value: k, checked: k === voz.qualidade }), h('span', {}, h('b', {}, q.nome), h('small', {}, q.detalhe))));
  const j = janela('Mostrar a tela', [ops, h('label', { classe: 'marca' }, som, 'Mandar também o som do computador')], { classe: 'pequena', rodape: [
    h('button', { type: 'button', classe: 'botao cheio', onclick: () => {
      const q = j.el.querySelector('input[name=q]:checked').value;
      guarda.por('telaSom', som.checked);
      j.fechar();
      voz.ligarTela(q, som.checked);
    } }, 'Escolher o que mostrar')] });
}

async function ajustes() {
  const eu = E.pessoas.get(E.eu), a = guarda.ler('audio', {});
  const nome = h('input', { type: 'text', id: 'aj-nome', maxLength: 24, value: eu.nome });
  let cor = eu.cor;
  const mudarPerfil = () => { const n = nome.value.trim(); if (n && (n !== eu.nome || cor !== eu.cor)) { rede.mandar('perfil', { nome: n, cor }); guarda.por('nome', n); guarda.por('cor', cor); } };
  const seletor = (id, rotulo) => ({ id, el: h('select', { id }), rotulo });
  const mic = seletor('aj-mic', 'Microfone'), saida = seletor('aj-saida', 'Onde ouvir'), cam = seletor('aj-cam', 'Câmera');
  const medidor = h('meter', { min: 0, max: 1, 'aria-label': 'Volume do microfone' });
  const marca = (k, texto, padrao, ao) => h('label', { classe: 'marca' }, h('input', { type: 'checkbox', checked: padrao, onchange: e => ao(e.target.checked) }), texto);
  const mudarAudio = (k, v) => { a[k] = v; guarda.por('audio', a); if (voz.canal) voz.abrirMic(); };

  let teste, ctx, laco;
  const pararTeste = () => { clearInterval(laco); teste?.getTracks().forEach(t => t.stop()); ctx?.close(); teste = ctx = null; };
  const testar = async () => {
    pararTeste();
    try {
      const atual = await navigator.mediaDevices.getUserMedia({ audio: { deviceId: a.mic ? { ideal: a.mic } : undefined } });
      if (!j.el.isConnected) { atual.getTracks().forEach(t => t.stop()); return; }
      teste = atual; ctx = new AudioContext();
      const an = ctx.createAnalyser(), d = new Float32Array(an.fftSize);
      ctx.createMediaStreamSource(teste).connect(an);
      laco = setInterval(() => { an.getFloatTimeDomainData(d); medidor.value = Math.min(1, Math.sqrt(d.reduce((s, x) => s + x * x, 0) / d.length) * 6); }, 60);
      await listar();
    } catch { aviso('O navegador não liberou o microfone. Clique no cadeado ao lado do endereço para permitir.', true); }
  };
  const listar = async () => {
    const ds = await navigator.mediaDevices?.enumerateDevices() ?? [];
    for (const [s, tipo, atual] of [[mic, 'audioinput', a.mic], [saida, 'audiooutput', guarda.ler('saida', '')], [cam, 'videoinput', guarda.ler('camera', '')]]) {
      s.el.replaceChildren(h('option', { value: '' }, 'Padrão do computador'), ...ds.filter(d => d.kind === tipo && d.deviceId && !['default', 'communications'].includes(d.deviceId)).map((d, i) => h('option', { value: d.deviceId, selected: d.deviceId === atual }, d.label || `${s.rotulo} ${i + 1}`)));
      s.el.value = atual ?? '';
      if (s.el.selectedIndex < 0) s.el.value = '';
    }
  };
  mic.el.onchange = () => { mudarAudio('mic', mic.el.value); testar(); };
  saida.el.onchange = () => { guarda.por('saida', saida.el.value); voz.reaplicar(); };
  cam.el.onchange = async () => { guarda.por('camera', cam.el.value); if (voz.locais.camera) { await voz.ligarCamera(); voz.ligarCamera(); } };
  const campo = s => [h('label', { for: s.id }, s.rotulo), s.el];

  const foto = h('div', { classe: 'foto-atual' }), arquivo = h('input', { type: 'file', accept: 'image/*', hidden: true, onchange: async () => { if (arquivo.files[0]) { await trocarFoto(arquivo.files[0]); arquivo.value = ''; } } });
  const mostrarFoto = () => { const p = E.pessoas.get(E.eu); if (p) foto.replaceChildren(avatar(p, 'media'), h('button', { type: 'button', classe: 'botao', onclick: () => arquivo.click() }, p.foto ? 'Trocar foto' : 'Pôr foto'), p.foto ? h('button', { type: 'button', classe: 'botao', onclick: () => rede.mandar('perfil', { nome: p.nome, cor: p.cor, foto: '' }) }, 'Tirar') : ''); };
  mostrarFoto(); E.aoMudarFoto = mostrarFoto;
  const filtro = h('select', { id: 'aj-filtro', onchange: () => { guarda.por('filtro', filtro.value); explica.textContent = FILTROS[filtro.value].detalhe; if (voz.canal) voz.abrirMic(); } }, Object.entries(FILTROS).map(([k, f]) => h('option', { value: k, selected: k === voz.filtro }, f.nome)));
  const explica = h('small', { classe: 'dica' }, FILTROS[voz.filtro].detalhe);

  const j = janela('Ajustes', [
    h('section', {}, h('h3', {}, 'Você'), foto, arquivo, h('label', { for: 'aj-nome' }, 'Nome'), nome,
      paleta(cor, i => { cor = i; })),
    secaoTemas(),
    h('section', {}, h('h3', {}, 'Conta'), h('small', { classe: 'dica' }, eu.conta ? 'Você entra em outro PC ou no celular com seu nome e senha.' : 'Sem senha, você só entra neste aparelho.'),
      h('div', { classe: 'lado-a-lado' }, h('button', { type: 'button', classe: 'botao', onclick: () => { j.fechar(); janelaConta(); } }, eu.conta ? 'Trocar a senha' : eu.visita ? 'Criar conta' : 'Criar senha'),
        eu.conta && h('button', { type: 'button', classe: 'botao', onclick: async () => { if (await confirmar('Sair da conta?', 'Neste aparelho você vai precisar do nome e da senha para voltar.', 'Sair')) rede.mandar('conta.sair'); } }, 'Sair da conta'))),
    h('section', {}, h('h3', {}, 'Voz e câmera'), campo(mic), h('div', { classe: 'teste' }, h('button', { type: 'button', classe: 'botao', onclick: testar }, 'Testar microfone'), medidor),
      window.HTMLMediaElement.prototype.setSinkId && campo(saida), campo(cam),
      h('label', { for: 'aj-filtro' }, 'Tirar barulho de fundo'), filtro, explica,
      marca('eco', 'Tirar eco (deixe ligado se usa caixa de som)', a.eco ?? true, v => mudarAudio('eco', v)),
      marca('ganho', 'Ajustar o volume do microfone sozinho', a.ganho ?? true, v => mudarAudio('ganho', v)),
      marca('apertar', 'Falar só segurando a tecla F9 (com a página aberta na frente)', guarda.ler('apertar', false), v => { guarda.por('apertar', v); voz.reaplicar(); })),
    h('section', {}, h('h3', {}, 'Avisos'), marca('sons', 'Sons ao entrar, sair e receber mensagem', guarda.ler('sons', true), v => guarda.por('sons', v)),
      window.Notification && marca('notificar', 'Avisar mensagens com a página em segundo plano', guarda.ler('notificar', false) && Notification.permission === 'granted', async v => { guarda.por('notificar', v && await Notification.requestPermission() === 'granted'); })),
    h('section', {}, h('h3', {}, 'Algo caiu ou travou?'), h('small', { classe: 'dica' }, 'O registro guarda a hora e o motivo de cada queda. Não leva conversa nem senha.'),
      h('div', { classe: 'lado-a-lado' }, h('button', { type: 'button', classe: 'botao', onclick: () => { if (!E.pessoas.get(E.eu)?.dono || !rede.mandar('registro')) baixarRegistro(); } }, icone('baixar'), 'Salvar registro'))),
    h('p', { classe: 'credito' }, 'Concordo, criado por Paulo (pauloxphp).'),
  ], { aoFechar: () => { pararTeste(); mudarPerfil(); E.aoMudarFoto = null; } });
  listar();
}

// ---- Eventos da voz e do teclado ----

voz.addEventListener('mudou', () => { if (montada) desenhar(); });
voz.addEventListener('fala', () => { if (montada) { marcarFala(); if (E.vista === 'palco') palco.fala(); } });
voz.addEventListener('bloqueado', () => aviso('Clique em qualquer lugar da página para liberar o som.'));
addEventListener('pointerdown', () => { for (const p of voz.pares.values()) if (p.som.paused && p.som.srcObject) p.som.play().catch(() => {}); });
voz.addEventListener('semSom', () => aviso('Seu microfone não está captando nada. Veja se o fone não está no mudo.', true));
voz.addEventListener('faleiMudo', () => aviso('Você está falando com o microfone fechado (Ctrl+M abre).'));
voz.addEventListener('telaSemSom', () => aviso('A tela está indo sem som. Para ter som, escolha "Tela inteira" ou uma guia e marque a opção de compartilhar áudio.'));
voz.addEventListener('erro', ({ detail: { onde, e } }) => {
  const negado = e.name === 'NotAllowedError';
  aviso({ mic: negado ? 'Microfone bloqueado: você só vai ouvir. Libere no cadeado ao lado do endereço e clique no microfone.' : 'Nenhum microfone funcionando: você só vai ouvir.',
    camera: negado ? 'Câmera bloqueada. Libere no cadeado ao lado do endereço.' : 'A câmera não abriu. Veja se outro programa está usando.',
    tela: 'Não deu para mostrar a tela.' }[onde], true);
});

addEventListener('keydown', e => {
  if (e.key === 'F9' && guarda.ler('apertar', false)) { e.preventDefault(); voz.apertar(true); }
  if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'm' && montada) { e.preventDefault(); trocarMudo(); }
});
addEventListener('keyup', e => { if (e.key === 'F9') voz.apertar(false); });
addEventListener('blur', () => voz.apertar(false));
addEventListener('beforeunload', e => { if (voz.locais.tela) e.preventDefault(); });

anota('versão da página: 3.0');
if (guarda.ler('token', '') || acesso.chave) { acesso.nome = guarda.ler('nome', ''); acesso.cor = guarda.ler('cor', 0); rede.ligar(); } else telaEntrada();
porTitulo(document.title);
window.concordo = { E, voz, rede }; // útil para testar no console
