// Peças que todos os testes usam. Como rodar: veja o topo de todos.js.
const { chromium } = require('playwright');
const { spawn, execFileSync } = require('child_process');
const fs = require('fs'), net = require('net'), os = require('os'), path = require('path');

const PROJETO = path.resolve(process.env.PROJETO || path.join(__dirname, '..'));
const NUVEM = !!process.env.NUVEM;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'concordo-teste-'));
const FOTOS = path.resolve(process.env.FOTOS || path.join(TMP, 'fotos'));
fs.mkdirSync(FOTOS, { recursive: true });
const dorme = ms => new Promise(r => setTimeout(r, ms));

// ---- Limpeza: nada fica ligado nem gravado depois do teste ----

const ligados = new Set();
process.on('exit', () => {
  for (const mata of ligados) mata();
  try { fs.rmSync(TMP, { recursive: true, force: true, maxRetries: 5 }); } catch { /* o sistema limpa depois */ }
});
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(s, () => process.exit(130));

// ---- Resultado ----

let falhas = 0;
function ok(nome, valeu, extra = '') {
  console.log((valeu ? 'ok    ' : 'FALHA ') + nome + (extra !== '' ? `  [${extra}]` : ''));
  if (!valeu) falhas++;
}

// ate repete a pergunta até a resposta ser verdadeira ou o tempo acabar.
async function ate(f, ms = 8000) {
  const t = Date.now();
  let v;
  do { try { v = await f(); } catch { v = null; } if (v) return v; await dorme(100); } while (Date.now() - t < ms);
  return v;
}

// aparece diz se o elemento surgiu a tempo.
const aparece = (p, seletor, ms = 5000) => p.waitForSelector(seletor, { timeout: ms }).then(() => true, () => false);

// ---- Servidor ----

const [DE, ATE] = (process.env.PORTAS || '9200-9299').split('-').map(Number);
const usadas = new Set();
async function porta() {
  const n = ATE - DE + 1, inicio = Math.floor(Math.random() * n);
  for (let i = 0; i < n; i++) {
    const p = DE + (inicio + i) % n;
    if (usadas.has(p)) continue;
    if (await new Promise(r => { const s = net.createServer().once('error', () => r(false)).listen(p, () => s.close(() => r(true))); })) { usadas.add(p); return p; }
  }
  throw new Error(`nenhuma porta livre entre ${DE} e ${ATE}`);
}

// programa compila o servidor. Com -race, o Go denuncia quando duas partes mexem no mesmo dado.
let pronto;
function programa() {
  if (pronto ??= process.env.CONCORDO) return pronto;
  const exe = path.join(TMP, 'concordo'), go = (extra, saida) => execFileSync('go', ['build', ...extra, '-o', exe, '.'], { cwd: PROJETO, stdio: ['ignore', saida, saida] });
  try { go(['-race'], 'ignore'); } catch { go([], 'inherit'); }
  return pronto = exe;
}

// servidor sobe uma sala nova.
async function servidor() {
  const dir = fs.mkdtempSync(path.join(TMP, 'sala-')), p = await porta(), exe = programa();
  const s = { base: 'http://localhost:' + p, porta: p, dir, registro: '' };
  let proc, mata;
  s.log = () => s.registro;
  // ligar também serve para voltar, no mesmo endereço, depois de parar.
  s.ligar = async () => {
    const x = NUVEM ? require('./nuvem.js').subir(exe, p, await porta(), dir) : { proc: spawn(exe, ['-ouvir', '127.0.0.1:' + p, '-dados', dir]) };
    proc = x.proc;
    mata = sinal => { try { NUVEM ? process.kill(-proc.pid, sinal) : proc.kill(sinal); } catch { /* já saiu */ } };
    const aoSair = () => mata('SIGKILL');
    ligados.add(aoSair); proc.on('exit', () => ligados.delete(aoSair));
    for (const c of [proc.stdout, proc.stderr]) c.on('data', d => { s.registro += d; if (process.env.VER) process.stderr.write(d); });
    if (!await ate(() => fetch(s.base + '/saude').then(r => r.ok), 40000)) throw new Error('o servidor não subiu:\n' + s.registro.slice(-2000));
    const acha = k => s.registro.match(new RegExp(`#${k}=(\\w+)`))?.[1];
    const { chave, convite, passe } = x.segredos ?? { chave: acha('chave'), convite: acha('convite'), passe: JSON.parse(fs.readFileSync(path.join(dir, 'sala.json'))).segredo_do_programa };
    Object.assign(s, { chave, convite, passe, dono: `${s.base}/#chave=${chave}`, link: `${s.base}/#convite=${convite}` });
  };
  s.parar = () => new Promise(r => {
    if (proc.exitCode !== null || proc.signalCode) return r();
    const insiste = setTimeout(mata, 8000, 'SIGKILL');
    proc.on('exit', () => { clearTimeout(insiste); r(); });
    mata('SIGTERM');
  });
  await s.ligar();
  return s;
}

// cru fala com a sala sem navegador: serve para imitar um programa antigo ou alguém mal-intencionado.
async function cru(s, entrar) {
  const ws = new WebSocket(s.base.replace('http', 'ws') + '/ws'), chegou = [];
  ws.onmessage = e => { if (e.data !== 'pong') chegou.push(JSON.parse(e.data)); };
  await new Promise((r, nao) => { ws.onopen = r; ws.onerror = () => nao(new Error('a sala não atendeu')); });
  const mandar = (t, d) => ws.send(JSON.stringify({ t, ...d })), espera = (t, ms) => ate(() => chegou.find(m => m.t === t), ms);
  mandar('entrar', entrar);
  await ate(() => chegou.length);
  return { mandar, espera, chegou, fechar: () => ws.close(1000) };
}

// ---- Navegador ----

const ARGS = (tela = 'display-media-type=monitor') => ['--use-fake-device-for-media-stream=' + tela, '--use-fake-ui-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns', '--autoplay-policy=no-user-gesture-required'];
const LIBERA = ['microphone', 'camera', 'clipboard-read', 'clipboard-write', 'notifications'];
const JANELA = { viewport: { width: 1280, height: 800 }, permissions: LIBERA, colorScheme: 'dark' };
const abrir = tela => chromium.launch({ args: ARGS(tela) });
// perfil é um navegador que guarda tudo numa pasta, como o de verdade: dá para fechar e abrir de novo.
const perfil = (nome, opc = {}) => chromium.launchPersistentContext(path.join(TMP, 'perfil-' + nome), { args: ARGS(), ...JANELA, ...opc });

const paginas = [];
// vigiar anota os erros da página, que o fim do teste confere. p.tolera diz quais são esperados.
function vigiar(p, nome = 'visita') {
  p.nome = nome; p.erros = []; paginas.push(p); p.setDefaultTimeout(12000);
  p.on('pageerror', e => p.erros.push(String(e)));
  p.on('console', m => { if (['error', 'warning'].includes(m.type())) p.erros.push(m.text()); });
  return p;
}

const SENHA = 'gato-azul-7';
// preencher escreve o nome e, se a tela pedir, a senha, e entra.
async function preencher(p, nome, senha = SENHA) {
  await p.waitForSelector('#nome');
  await p.fill('#nome', nome);
  if (await p.$('#senha')) await p.fill('#senha', senha);
  await p.click('button[type=submit]');
}
const dentro = p => p.waitForSelector('.canal', { state: 'attached' });

// pessoa abre a sala num aparelho novo. Com nome, já entra. antes é um código que roda antes da página.
async function pessoa(b, url, nome, { senha, antes, ...opc } = {}) {
  const c = await b.newContext({ ...JANELA, ...opc }), p = vigiar(await c.newPage(), nome);
  if (antes) await p.addInitScript(antes);
  await p.goto(url);
  if (nome) { await preencher(p, nome, senha); await dentro(p); }
  return p;
}

const voz = (p, canal = 'Sala') => p.click(`.canal button:has-text("${canal}")`);
const ligacoes = p => p.evaluate(() => [...concordo.voz.pares.values()].map(x => x.pc.connectionState).join());
// todosLigados espera todos se ouvirem.
const todosLigados = (ps, ms = 15000) => ate(async () => { for (const p of ps) if (await ligacoes(p) !== Array(ps.length - 1).fill('connected').join()) return false; return true; }, ms);
const mostrarTela = async (p, opcao) => { await p.click('[aria-label="Mostrar a tela"]'); if (opcao) await p.click(`input[value=${opcao}]`); await p.click('text=Escolher o que mostrar'); };
// quadros conta os quadros que a pessoa já viu da tela de alguém.
const quadros = p => p.evaluate(() => { const v = document.querySelector('.quadro.tela video'); return v?.videoWidth ? v.getVideoPlaybackQuality().totalVideoFrames : 0; });
const lista = p => p.evaluate(() => [...document.querySelectorAll('.gente li')].map(l => l.querySelector('span:not(.avatar)').firstChild.textContent));

// meio é uma internet de mentira entre a página e a sala. cortar derruba tudo e recusa
// ligações novas até religar; congelar deixa a ligação aberta sem passar nada.
async function meio(alvo) {
  const cs = new Set(), p = await porta();
  let cortado = false, congelado = false;
  const srv = net.createServer(a => {
    if (cortado) { a.resetAndDestroy(); return; }
    const b = net.connect(alvo, '127.0.0.1'), par = { a, b }, fim = () => { a.destroy(); b.destroy(); cs.delete(par); };
    cs.add(par);
    for (const x of [a, b]) x.on('error', fim).on('close', fim);
    if (congelado) { a.pause(); b.pause(); }
    a.on('data', d => b.write(d)); b.on('data', d => a.write(d));
  }).listen(p, '127.0.0.1');
  return {
    porta: p, base: 'http://localhost:' + p,
    cortar() { cortado = true; for (const { a, b } of [...cs]) { a.resetAndDestroy(); b.resetAndDestroy(); } },
    religar() { cortado = false; },
    congelar(v) { congelado = v; for (const { a, b } of cs) for (const x of [a, b]) v ? x.pause() : x.resume(); },
    fechar() { srv.close(); for (const { a, b } of cs) { a.destroy(); b.destroy(); } },
  };
}

// ---- Moldura ----

// teste roda f, que recebe o navegador b já aberto (com tela: null, abre quando quiser), confere os erros das páginas e sai com 0 (passou), 1 (falhou) ou 2 (quebrou).
async function teste(f, { limite = 300, tela } = {}) {
  setTimeout(() => { console.log(`QUEBROU passou de ${limite} s`); process.exit(2); }, limite * 1000).unref();
  const navegadores = [], salas = [], sobe = async () => { const s = await servidor(); salas.push(s); return s; };
  try {
    const abre = async () => navegadores[navegadores.push(await abrir(tela ?? undefined)) - 1];
    await f({ b: tela === null ? null : await abre(), servidor: sobe, abrir: abre });
    for (const p of paginas) { const e = p.erros.filter(x => !p.tolera?.test(x)); if (e.length) ok('sem erros na página de ' + p.nome, false, e.slice(0, 3).join(' | ').slice(0, 600)); }
    ok('nenhum erro nas páginas nem no servidor', !paginas.some(p => p.erros.some(x => !p.tolera?.test(x))) && !salas.some(s => /DATA RACE|panic:|Uncaught|exceeded/.test(s.log())), salas.map(s => s.log().match(/DATA RACE|panic:.*|Uncaught.*|exceeded.*/)?.[0]).filter(Boolean).join());
    for (const b of navegadores) await b.close();
    for (const s of salas) await s.parar();
  } catch (e) { const l = String(e.stack ?? e).replace(/\x1b\[\d+m/g, '').split('\n'); console.log('QUEBROU', [...l.slice(0, 4), ...l.filter(x => x.includes(__dirname)).slice(-2)].join('\n  ').slice(0, 900)); process.exit(2); }
  process.exit(falhas ? 1 : 0);
}
const QUEDA = /WebSocket|ERR_CONNECTION|ERR_EMPTY|Failed to load resource/; // o que o navegador reclama quando a sala some

module.exports = { teste, ok, ate, aparece, dorme, porta, programa, cru, perfil, vigiar, pessoa, preencher, dentro, voz, ligacoes, todosLigados, mostrarTela, quadros, lista, meio, NUVEM, FOTOS, SENHA, QUEDA };
