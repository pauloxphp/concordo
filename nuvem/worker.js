// A sala do Concordo na rede da Cloudflare: mesma conversa que o servidor em Go
// (pasta sala), sem depender de nenhum PC ligado. A página é servida daqui; a
// sala é um Durable Object, que guarda tudo e dorme quando ninguém fala.
//
// Criado por Paulo (pauloxphp). Copyright (c) 2026.
import { DurableObject } from 'cloudflare:workers';
import { PAGINAS } from './paginas.js';

const DA_SALA = /^\/(ws|enviar|entrada|saude|dono|arquivo\/.*)$/;
const TIPOS = { wasm: 'application/wasm', html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', woff2: 'font/woff2', svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json' };

export default {
  async fetch(pedido, env) {
    const url = new URL(pedido.url);
    let r;
    if (DA_SALA.test(url.pathname)) {
      const id = env.SALA.idFromName('sala');
      r = await env.SALA.get(id, { locationHint: 'sam' }).fetch(pedido);
      if (r.status === 101) return r;
    } else r = pagina(pedido, url);
    const h = new Headers(r.headers);
    if (!h.has('Content-Security-Policy')) h.set('Content-Security-Policy', "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; font-src 'self'; manifest-src 'self'; img-src 'self' blob: data:; media-src 'self' blob:; connect-src 'self' ws://" + url.host + ' wss://' + url.host + "; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    h.set('X-Content-Type-Options', 'nosniff');
    h.set('Referrer-Policy', 'no-referrer');
    h.set('Permissions-Policy', 'camera=(self), microphone=(self), display-capture=(self), geolocation=()');
    return new Response(r.body, { status: r.status, headers: h });
  },
};

function pagina(pedido, url) {
  if (pedido.method !== 'GET' && pedido.method !== 'HEAD') return new Response('Não dá.', { status: 405 });
  const nome = url.pathname.slice(1) || 'index.html';
  const p = Object.hasOwn(PAGINAS, nome) ? PAGINAS[nome] : null;
  if (!p) return new Response('Não encontrado.', { status: 404 });
  const h = { 'Content-Type': TIPOS[nome.split('.').pop()] ?? 'text/plain; charset=utf-8', ETag: p.etag, 'Cache-Control': 'no-cache' };
  if (pedido.headers.get('If-None-Match')?.replace('W/', '') === p.etag) return new Response(null, { status: 304, headers: h });
  return new Response(p.dados, { headers: h });
}

// ---- Regras iguais às do servidor em Go ----

const MAX = { texto: 4000, nome: 24, canais: 50, pessoas: 200, anexos: 10, arquivo: 25 * 1024 * 1024, disco: 800 * 1024 * 1024, foto: 400 * 1024 };
// o que é, quantos de uma vez, quantos por segundo
const FREIOS = { perfil: ['grava', 8, 1 / 3], 'canal.criar': ['grava', 8, 1 / 3], 'conta.senha': ['grava', 8, 1 / 3], voz: ['voz', 40, 10], estado: ['voz', 40, 10], historico: ['historico', 40, 5], digitando: ['digitando', 10, 1] };
const CALADO = 150000, PORTA = 20000, MAX_LIGACOES = 600;
const PAGINA = 60, PARTE = 1.5 * 1024 * 1024;
const ABRE = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'video/mp4', 'video/webm', 'audio/mpeg', 'audio/wave', 'application/ogg']);

const hexa = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const sorteio = n => hexa(crypto.getRandomValues(new Uint8Array(n)));
const codigo = () => [...crypto.getRandomValues(new Uint8Array(16))].map(x => 'abcdefghijklmnopqrstuvwxyz234567'[x & 31]).join('');
const resumo = async s => hexa(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

function igual(a, b) {
  const [x, y] = [a, b].map(s => new TextEncoder().encode(String(s ?? '')));
  return x.length > 0 && x.length === y.length && crypto.subtle.timingSafeEqual(x, y);
}

// limpar tira caracteres invisíveis e corta no tamanho.
function limpar(s, max) {
  s = String(s ?? '').normalize('NFC').replace(/[\p{Cc}\ufffd]/gu, ' ').replace(/(?!\u200d)\p{Cf}/gu, '').trim().split(/\s+/).join(' ');
  s = [...s].slice(0, max).join('').trim();
  return chaveDoNome(s) ? s : '';
}

// Conta é o nome mais uma senha. A senha nunca chega aqui: a página a embaralha com o sal
// da sala (web/conta.js) e manda só a prova. Guarda v1$sal$resumo, como o servidor em Go.
const ERROS_LIVRES = 5, MAX_APARELHOS = 10, VOLTA = 25000;
const provaValida = p => /^[0-9a-f]{64}$/.test(String(p ?? ''));
async function fazerConta(prova) { const sal = sorteio(8); return `v1$${sal}$${await resumo(sal + prova)}`; }
async function confere(conta, prova) { const [v, sal, r] = String(conta ?? '').split('$'); return v === 'v1' && igual(r, await resumo(sal + String(prova))); }

// chaveDoNome junta os nomes que parecem iguais na tela, como em sala/dados.go.
const chaveDoNome = n => String(n).normalize('NFKC').replace(/[\p{Cf}\p{Default_Ignorable_Code_Point}\p{Variation_Selector}]/gu, '').toLowerCase().trim().split(/\s+/).join(' ');

const cor = n => Math.max(0, Math.trunc(Number(n)) || 0) % 8;
const estado = r => ({ mudo: !!r.mudo, surdo: !!r.surdo, camera: !!r.camera, tela: !!r.tela, semSom: !!r.semSom });

// tipoPeloConteudo olha os primeiros bytes, não o que o navegador diz.
function tipoPeloConteudo(b) {
  const t = String.fromCharCode(...b.subarray(0, 16)), em = (o, s) => t.startsWith(s, o);
  if (em(0, '\x89PNG\r\n\x1a\n')) return 'image/png';
  if (em(0, '\xff\xd8\xff')) return 'image/jpeg';
  if (em(0, 'GIF87a') || em(0, 'GIF89a')) return 'image/gif';
  if (em(0, 'RIFF') && em(8, 'WEBP')) return 'image/webp';
  if (em(0, 'RIFF') && em(8, 'WAVE')) return 'audio/wave';
  if (em(4, 'ftypavif')) return 'image/avif';
  if (em(4, 'ftyp')) return 'video/mp4';
  if (em(0, '\x1aE\xdf\xa3')) return 'video/webm';
  if (em(0, 'OggS')) return 'application/ogg';
  if (em(0, 'ID3') || b[0] === 0xff && (b[1] & 0xe6) === 0xe2) return 'audio/mpeg';
  return 'application/octet-stream';
}

export class Sala extends DurableObject {
  #baldes = new Map();

  constructor(ctx, env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`CREATE TABLE IF NOT EXISTS conf (k TEXT PRIMARY KEY, v TEXT);
      CREATE TABLE IF NOT EXISTS mensagens (id INTEGER PRIMARY KEY AUTOINCREMENT, canal TEXT, j TEXT);
      CREATE INDEX IF NOT EXISTS por_canal ON mensagens (canal, id);
      CREATE TABLE IF NOT EXISTS arquivos (id TEXT PRIMARY KEY, j TEXT, tam INTEGER, em INTEGER, usado INTEGER DEFAULT 0);
      CREATE TABLE IF NOT EXISTS partes (arquivo TEXT, n INTEGER, dados BLOB, PRIMARY KEY (arquivo, n));
      CREATE TABLE IF NOT EXISTS tentativas (pessoa TEXT PRIMARY KEY, erros INTEGER, ate INTEGER);
      CREATE TABLE IF NOT EXISTS ausentes (sid TEXT PRIMARY KEY, pessoa TEXT, voz TEXT, em INTEGER);
      CREATE TABLE IF NOT EXISTS guardados (id INTEGER PRIMARY KEY AUTOINCREMENT, sid TEXT, j TEXT);
      CREATE TABLE IF NOT EXISTS registro (id INTEGER PRIMARY KEY AUTOINCREMENT, em INTEGER, texto TEXT)`);
    // "ping" é respondido sem acordar a sala, então ficar conectado não gasta o limite grátis.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
    const c = this.ler();
    if (!c || !igual(c.chave, env.CHAVE)) {
      // Primeira vez, ou o dono instalou de novo com outra chave.
      this.c = { grupo: limpar(env.GRUPO, MAX.nome) || 'Concordo', convite: env.CONVITE || codigo(), marca: 'concordo', livre: false, barrados: [], pessoas: [],
        canais: [['geral', false], ['prints e links', false], ['Sala', true], ['Jogando', true]].map(([nome, voz]) => ({ id: sorteio(8), nome, voz })),
        ice: [{ urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302'] }], ...c, chave: env.CHAVE, segredo: env.SEGREDO };
      this.salvar();
    } else this.c = c;
    if (!this.c.sal) { this.c.sal = sorteio(16); this.salvar(); }
    if (!this.c.marca) { // sala criada quando o programa ainda se chamava Resenha
      if (this.c.grupo === 'Resenha') this.c.grupo = 'Concordo';
      this.c.marca = 'concordo';
      this.salvar();
    }
  }

  ler() { const r = [...this.sql.exec("SELECT v FROM conf WHERE k = 'sala'")][0]; return r && JSON.parse(r.v); }
  salvar() { this.sql.exec("INSERT INTO conf VALUES ('sala', ?) ON CONFLICT (k) DO UPDATE SET v = excluded.v", JSON.stringify(this.c)); }

  // ---- Conexões ----

  // O estado de cada conexão vai junto dela, para sobreviver quando a sala dorme.
  #todas(menos) { return this.ctx.getWebSockets().filter(w => w !== menos && w.readyState === WebSocket.OPEN).map(ws => ({ ws, ...ws.deserializeAttachment() })).filter(c => c.pessoa); }
  #guardar({ ws, ...e }) { ws.serializeAttachment(e); }
  #mandar(c, v) { try { c.ws.send(JSON.stringify(v)); } catch { /* caiu agora; o fechamento cuida */ } }
  #todos(v) { const s = JSON.stringify(v); for (const c of this.#todas()) try { c.ws.send(s); } catch { /* idem */ } }
  // Quem caiu agora há pouco continua com o lugar guardado na voz.
  #ausentes() { return [...this.sql.exec('SELECT sid, pessoa, voz FROM ausentes')].map(l => ({ sid: l.sid, pessoa: l.pessoa, voz: JSON.parse(l.voz) })); }
  #online() { return new Set([...this.#todas(), ...this.#ausentes()].map(c => c.pessoa)); }
  #pessoa(id) { return this.c.pessoas.find(p => p.id === id); }
  #porNome(n) { n = chaveDoNome(n); return this.c.pessoas.find(p => chaveDoNome(p.nome) === n); }

  #mudou(menos) {
    const todas = this.#todas(menos), lugares = [...todas, ...this.#ausentes()], on = new Set(lugares.map(c => c.pessoa));
    const v = JSON.stringify({ t: 'sala', livre: this.c.livre, barrados: this.c.barrados.length, grupo: this.c.grupo, canais: this.c.canais,
      pessoas: this.c.pessoas.map(p => ({ id: p.id, nome: p.nome, cor: p.cor, dono: !!p.dono, online: on.has(p.id), conta: !!p.conta, visita: !!p.visita, foto: p.foto })),
      voz: lugares.filter(c => c.voz).map(c => ({ sid: c.sid, pessoa: c.pessoa, ...c.voz })).sort((a, b) => a.sid < b.sid ? -1 : 1) });
    for (const c of todas) try { c.ws.send(v); } catch { /* idem */ }
  }
  #gravarEMudar() { this.salvar(); this.#mudou(); }

  // usar limita a frequência de uma conexão ou de uma pessoa, conforme o quem.
  #usar(quem, nome, max, porSeg) {
    const k = quem + nome, agora = Date.now(), b = this.#baldes.get(k) ?? { tem: max, em: agora };
    b.tem = Math.min(max, b.tem + (agora - b.em) / 1000 * porSeg); b.em = agora;
    this.#baldes.set(k, b);
    if (b.tem < 1) return false;
    b.tem--;
    return true;
  }

  // freio limita, por pessoa e não por conexão, o que grava ou avisa todo mundo.
  #freio(t, pessoa) {
    const f = FREIOS[t];
    if (!f) return true;
    if (this.#baldes.size > 2000) this.#baldes.clear();
    return this.#usar(pessoa, f[0], f[1], f[2]);
  }

  async fetch(pedido) {
    const url = new URL(pedido.url);
    switch (true) {
      case url.pathname === '/saude': return new Response('resenha'); // os programas dos amigos esperam esta palavra (amigos/amigos.go)
      case url.pathname === '/entrada': return Response.json({ livre: this.c.livre, sal: this.c.sal }, { headers: { 'Cache-Control': 'no-store' } });
      case url.pathname === '/dono': return this.#dono(pedido);
      case url.pathname === '/enviar': return this.#enviar(pedido, url);
      case url.pathname.startsWith('/arquivo/'): return this.#baixar(pedido, url);
    }
    if (pedido.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('Só para a página da sala.', { status: 426 });
    const origem = pedido.headers.get('Origin');
    if (origem && new URL(origem).host !== url.host) return new Response('Outro site não entra.', { status: 403 });
    if (this.ctx.getWebSockets().length >= MAX_LIGACOES) return new Response('Muita gente ao mesmo tempo.', { status: 503 });
    const [de, para] = Object.values(new WebSocketPair());
    this.ctx.acceptWebSocket(para);
    para.serializeAttachment({ sid: sorteio(8), em: Date.now() });
    await this.#marcar(Date.now() + PORTA + 500);
    return new Response(null, { status: 101, webSocket: de });
  }

  async webSocketMessage(ws, texto) {
    const e = ws.deserializeAttachment();
    let r;
    try { if (typeof texto !== 'string' || texto.length > 262144) throw 0; r = JSON.parse(texto); if (!r || typeof r !== 'object') throw 0; } catch { ws.close(1008); return; }
    if (!e.pessoa) {
      if (r.t === 'entrar') await this.#entrar(ws, e, r); else ws.close(1008);
      return;
    }
    if (!this.#usar(e.sid, 'conta', 600, 100)) return;
    if (!this.#freio(r.t, e.pessoa)) { if (FREIOS[r.t][0] === 'grava') this.#mandar({ ws }, { t: 'aviso', texto: 'Calma: mudanças demais em pouco tempo.' }); return; }
    if (r.t === 'conta.senha') await this.#trocarSenha({ ws, ...e }, r);
    else if (r.t === 'conta.nova') await this.#senhaProvisoria({ ws, ...e }, r);
    else this.#tratar({ ws, ...e }, r);
  }

  webSocketClose(ws, codigo, motivo) { this.#saiu(ws, codigo, motivo); }
  webSocketError(ws) { this.#saiu(ws, 0); }
  #saiu(ws, codigo, motivo) {
    const e = ws.deserializeAttachment();
    for (const k of ['conta', 'fala']) this.#baldes.delete(e?.sid + k);
    try { ws.serializeAttachment({}); ws.close(1000); } catch { /* já fechou */ }
    if (!e?.pessoa) return;
    const p = this.#pessoa(e.pessoa), quis = codigo === 1000 || codigo === 1001, calado = motivo === 'calado';
    this.#registrar(quis ? `${p?.nome ?? 'Alguém'} saiu` : `${p?.nome ?? 'Alguém'} caiu (${calado ? 'parou de responder' : codigo ? `código ${Number(codigo)}` : 'a rede cortou'})`);
    // A voz vai direto de um PC para o outro e pode continuar: guarda o lugar até a pessoa voltar.
    if (!quis && !calado && e.voz && p) {
      this.sql.exec('INSERT OR REPLACE INTO ausentes VALUES (?, ?, ?, ?)', e.sid, e.pessoa, JSON.stringify(e.voz), Date.now());
      this.#marcar(Date.now() + VOLTA + 500);
    } else this.#mudou(ws);
  }

  // marcar acorda a sala na hora mais próxima que alguém pediu.
  async #marcar(quando) { const ja = await this.ctx.storage.getAlarm(); if (ja === null || ja > quando) await this.ctx.storage.setAlarm(quando); }

  // Quem não voltou a tempo perde o lugar; quem ligou e não entrou, ou está na voz e
  // parou de dar sinal de vida, é desligado. Ficar em silêncio não conta: o sinal é da página.
  async alarm() {
    const agora = Date.now(), foram = [...this.sql.exec('SELECT sid, pessoa FROM ausentes WHERE em <= ?', agora - VOLTA)];
    for (const l of foram) { this.#registrar(`${this.#pessoa(l.pessoa)?.nome ?? 'Alguém'} não voltou`); this.#esquecer(l.sid); }
    if (foram.length) this.#mudou();
    let proximo = Infinity;
    for (const ws of this.ctx.getWebSockets()) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const e = ws.deserializeAttachment() ?? {}, visto = Math.max(e.em ?? 0, this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0);
      if (!e.pessoa) { if (agora - (e.em ?? 0) >= PORTA) ws.close(1008); else proximo = Math.min(proximo, e.em + PORTA); }
      else if (e.voz) { if (agora - visto >= CALADO) this.#saiu(ws, 0, 'calado'); else proximo = Math.min(proximo, visto + CALADO); }
    }
    const [resta] = [...this.sql.exec('SELECT MIN(em) AS em FROM ausentes')];
    if (resta?.em) proximo = Math.min(proximo, resta.em + VOLTA);
    if (proximo < Infinity) await this.#marcar(Math.max(agora + 1000, proximo + 500));
  }
  #esquecer(sid) { this.sql.exec('DELETE FROM ausentes WHERE sid = ?', sid); this.sql.exec('DELETE FROM guardados WHERE sid = ?', sid); }

  // registrar anota quedas e voltas para o dono achar problemas. Nunca leva mensagem,
  // senha, convite nem endereço de ninguém.
  #registrar(texto) {
    const { id } = this.sql.exec('INSERT INTO registro (em, texto) VALUES (?, ?) RETURNING id', Date.now(), texto).one();
    if (id % 100 === 0) this.sql.exec('DELETE FROM registro WHERE id < ?', id - 1000);
  }

  // O número da conexão tem um selo que prova que foi esta sala que o deu a esta pessoa.
  async #selo(n, pessoa) { return (await resumo(`sid/${this.c.chave}/${pessoa}/${n}`)).slice(0, 16); }

  // dono atende o programa do dono: quem está na sala e o que vai no programa dos amigos.
  async #dono(pedido) {
    if (!igual(this.c.chave, pedido.headers.get('X-Chave'))) return new Response('Não dá.', { status: 403 });
    if (pedido.method === 'POST') { const { livre } = await pedido.json(); this.c.livre = !!livre; this.#gravarEMudar(); }
    const on = this.#online(), { grupo, segredo, convite, livre } = this.c;
    return Response.json({ grupo, segredo, convite, livre, versao: this.env.VERSAO ?? '', presentes: this.c.pessoas.filter(p => on.has(p.id)).map(p => p.nome).sort((a, b) => a.localeCompare(b, 'pt-BR')) }, { headers: { 'Cache-Control': 'no-store' } });
  }

  // ---- Entrada ----

  async #entrar(ws, e, r) {
    let p, token, tk;
    try { [p, token, tk] = await this.#conferir(r); } catch (erro) {
      if (!erro.motivo) throw erro;
      if (erro.motivo === 'convite' || erro.motivo === 'senha') await new Promise(f => setTimeout(f, 1000));
      this.#mandar({ ws }, { t: 'recusado', motivo: erro.motivo });
      try { ws.close(1000); } catch { /* já fechou */ }
      return;
    }
    const pedido = String(r.sid ?? ''), n = sorteio(8), selo = await this.#selo(n, p.id);
    const meu = /^[0-9a-f]{32}$/.test(pedido) && igual(pedido.slice(16), await this.#selo(pedido.slice(0, 16), p.id));
    const sid = meu ? pedido : n + selo;
    if (ws.readyState !== WebSocket.OPEN) return; // desistiu enquanto a sala conferia
    let voz, guardados = [];
    if (meu) {
      const velha = this.#todas(ws).find(c => c.sid === sid), [ausente] = [...this.sql.exec('SELECT voz, em FROM ausentes WHERE sid = ?', sid)];
      if (velha) { voz = velha.voz; velha.ws.serializeAttachment({}); velha.ws.close(1000); } // meio aberta: ela só não sabia que tinha caído
      else if (ausente) { voz = JSON.parse(ausente.voz); this.#registrar(`${p.nome} voltou depois de ${((Date.now() - ausente.em) / 1000).toFixed(1)} s`); }
      guardados = [...this.sql.exec('SELECT j FROM guardados WHERE sid = ? ORDER BY id', sid)];
      this.#esquecer(sid);
    }
    if (!voz) this.#registrar(`${p.nome} entrou`);
    this.#guardar({ ws, sid, pessoa: p.id, tk, em: Date.now(), ap: r.aparelho ? await resumo(String(r.aparelho)) : '', ...(voz && { voz }) });
    const ultimas = {};
    for (const c of this.c.canais) if (!c.voz) { const { id } = this.sql.exec('SELECT MAX(id) AS id FROM mensagens WHERE canal = ?', c.id).one(); if (id) ultimas[c.id] = id; }
    ws.send(JSON.stringify({ t: 'ola', sid, naVoz: !!voz, eu: p.id, ice: this.c.ice, maxArquivo: MAX.arquivo, endereco: '', convite: this.c.convite, ultimas, ping: true, ...(token && { token }) }));
    this.#mudou();
    for (const g of guardados) ws.send(g.j);
  }

  async #conferir(r) {
    const negar = motivo => { throw { motivo }; }, nomeDado = limpar(r.nome, MAX.nome), prova = String(r.prova ?? '');
    const tk = r.token && !r.modo ? await resumo(String(r.token)) : null, ap = String(r.aparelho ?? '').length >= 16 ? await resumo(String(r.aparelho)) : null;
    const token = codigo() + codigo(), senha = await resumo(token);
    const nova = r.modo === 'criar' && provaValida(prova) ? await fazerConta(prova) : '';
    const lida = r.modo === 'conta' ? this.#porNome(nomeDado)?.conta : '', certa = !!lida && await confere(lida, prova);
    // Daqui em diante nada espera, então dois pedidos juntos não se atropelam.
    const guardar = p => { p.senhas = [...(p.senhas ?? []), senha].slice(-MAX_APARELHOS); this.#lembrar(p, ap); this.salvar(); return [p, token, senha]; };
    let p = tk && this.c.pessoas.find(x => x.senhas?.includes(tk));
    const dono = igual(this.c.chave, r.chave);
    if (!dono && !p?.dono && ap && this.c.barrados.includes(ap)) negar('removido');
    if (p && (p.dono || !dono)) { if (this.#lembrar(p, ap)) this.salvar(); return [p, , tk]; }
    if (r.modo === 'conta') { // não precisa de convite
      p = this.#porNome(nomeDado);
      if (!p?.conta) negar('senha');
      const erro = this.#tentar(p, ap, certa && p.conta === lida);
      if (erro) negar(erro);
      return guardar(p);
    }
    if (!dono && !this.c.livre && !igual(this.c.convite, r.convite) && !igual(this.c.segredo, r.passe)) negar('convite');
    if (dono && !p) p = this.c.pessoas.find(x => x.dono);
    if (r.modo === 'criar' && !nova) negar('fraca');
    if (!p) {
      let nome = nomeDado, visita = false;
      if (!nome && (dono || r.modo === 'criar')) negar('nome');
      if (!nome) { visita = true; let i = 1; while (this.#porNome('Convidado ' + i)) i++; nome = 'Convidado ' + i; }
      const on = this.#online();
      if (this.c.pessoas.length >= MAX.pessoas) this.c.pessoas = this.c.pessoas.filter(x => !x.visita || on.has(x.id));
      p = this.#porNome(nome);
      if (p) {
        if (p.conta) negar('temconta');
        if (p.dono || on.has(p.id)) negar('ocupado');
        if (!r.souEu) negar('repetido');
      } else {
        if (this.c.pessoas.length >= MAX.pessoas) negar('cheia');
        if (!dono && !this.#usar('', 'novas', 40, 1 / 15)) negar('muitos');
        p = { id: sorteio(8), nome, cor: cor(r.cor), visita };
        this.c.pessoas.push(p);
      }
    }
    if (nova) Object.assign(p, { conta: nova, senhas: [], visita: false });
    p.dono ||= dono;
    return guardar(p);
  }

  // tentar gasta uma tentativa de senha. Depois da quinta errada, espera 1, 2, 4... até 60 minutos.
  // Cada aparelho que já entrou na conta tem sua contagem: quem só sabe o nome não tranca o dono dela.
  #tentar(p, ap, certa) {
    const id = p.id + (ap && p.aparelhos?.includes(ap) ? ap : '');
    const t = [...this.sql.exec('SELECT erros, ate FROM tentativas WHERE pessoa = ?', id)][0] ?? { erros: 0, ate: 0 };
    if (Date.now() < t.ate) return 'espera';
    if (certa) { this.sql.exec('DELETE FROM tentativas WHERE pessoa = ?', id); return ''; }
    const erros = t.erros + 1, n = erros - ERROS_LIVRES;
    this.sql.exec('INSERT OR REPLACE INTO tentativas VALUES (?, ?, ?)', id, erros, n < 0 ? 0 : Date.now() + Math.min(60, 2 ** n) * 60000);
    return 'senha';
  }

  // tirarQuemNaoTemMais desliga os aparelhos que estão dentro com um acesso que não vale mais.
  #tirarQuemNaoTemMais(p) {
    for (const a of this.#ausentes()) if (a.pessoa === p.id) this.#esquecer(a.sid);
    for (const o of this.#todas()) if (o.pessoa === p.id && !p.senhas.includes(o.tk)) { this.#mandar(o, { t: 'recusado', motivo: 'senhaMudou' }); o.ws.serializeAttachment({}); o.ws.close(1000); }
  }

  // trocarSenha cria ou troca a senha de quem já está dentro.
  async #trocarSenha(c, r) {
    const lida = this.#pessoa(c.pessoa)?.conta, certa = !!lida && await confere(lida, r.provaAtual), nova = provaValida(r.prova) ? await fazerConta(r.prova) : '';
    const p = this.#pessoa(c.pessoa), nao = erro => this.#mandar(c, { t: 'conta', erro });
    if (!p) return;
    const erro = p.conta && this.#tentar(p, c.ap, certa && p.conta === lida);
    if (erro) return nao(erro);
    const nome = p.visita ? limpar(r.nome, MAX.nome) : p.nome, o = this.#porNome(nome);
    if (!nome) return nao('nome');
    if (o && o !== p) return nao('temconta');
    if (!nova) return nao('fraca');
    // Os outros aparelhos vão precisar da senha nova.
    Object.assign(p, { conta: nova, nome, visita: false, senhas: [c.tk] });
    this.#tirarQuemNaoTemMais(p);
    this.#gravarEMudar();
    this.#mandar(c, { t: 'conta' });
  }

  // senhaProvisoria é para quem esqueceu: a página do dono sorteia uma senha, ele passa para
  // a pessoa e ela troca depois.
  async #senhaProvisoria(c, r) {
    if (!provaValida(r.prova)) return;
    const conta = await fazerConta(r.prova), p = this.#pessoa(r.pessoa);
    if (!this.#pessoa(c.pessoa)?.dono || !p || p.dono) return;
    Object.assign(p, { conta, senhas: [], visita: false });
    this.sql.exec('DELETE FROM tentativas WHERE substr(pessoa, 1, ?) = ?', p.id.length, p.id); // em todos os aparelhos
    this.#tirarQuemNaoTemMais(p);
    this.#gravarEMudar();
    this.#mandar(c, { t: 'senha.provisoria', pessoa: p.id });
  }

  #lembrar(p, ap) { if (!ap || p.aparelhos?.includes(ap)) return false; p.aparelhos = [...(p.aparelhos ?? []), ap].slice(-MAX_APARELHOS); return true; }

  // ---- Pedidos ----

  #tratar(c, r) {
    const eu = this.#pessoa(c.pessoa);
    if (!eu) return;
    const canal = voz => this.c.canais.find(x => x.id === r.canal && x.voz === voz);
    switch (r.t) {
      case 'sinal': {
        if (!c.voz) return;
        const v = { t: 'sinal', de: c.sid, vez: c.voz.vez, d: r.d }, o = this.#todas().find(x => x.sid === r.para);
        if (o) { if (o.voz?.canal === c.voz.canal) this.#mandar(o, v); return; }
        const a = this.#ausentes().find(x => x.sid === r.para);
        if (a?.voz.canal === c.voz.canal && this.sql.exec('SELECT COUNT(*) AS n FROM guardados WHERE sid = ?', a.sid).one().n < 300 && JSON.stringify(v).length < 65536) this.sql.exec('INSERT INTO guardados (sid, j) VALUES (?, ?)', a.sid, JSON.stringify(v));
        return;
      }
      case 'voz': return this.#voz(c, r);
      case 'estado':
        if (!c.voz) return;
        c.voz = { canal: c.voz.canal, vez: c.voz.vez, ...estado(r) };
        this.#guardar(c);
        return this.#mudou();
      case 'digitando': if (canal(false)) this.#todos({ t: 'digitando', canal: r.canal, pessoa: eu.id }); return;
      case 'historico': return canal(false) && this.#historico(c, r);
      case 'mensagem': return canal(false) && this.#mensagem(c, eu, r);
      case 'apagar': return this.#apagar(eu, r);
      case 'perfil': {
        const nome = limpar(r.nome, MAX.nome), o = this.#porNome(nome);
        if (!nome || o && o !== eu) return this.#mandar(c, { t: 'aviso', texto: 'Esse nome já está em uso.' });
        if (r.foto !== undefined && !this.#trocarFoto(eu, String(r.foto ?? ''))) this.#mandar(c, { t: 'aviso', texto: 'Essa imagem não serve de foto.' });
        eu.visita &&= nome === eu.nome;
        Object.assign(eu, { nome, cor: cor(r.cor) });
        return this.#gravarEMudar();
      }
      case 'conta.sair': // esquece só este aparelho
        eu.senhas = eu.senhas?.filter(x => x !== c.tk);
        this.salvar();
        return this.#mandar(c, { t: 'conta.saiu' });
      case 'canal.criar': {
        const nome = limpar(r.nome, MAX.nome);
        if (!nome || this.c.canais.length >= MAX.canais) return;
        this.c.canais.push({ id: sorteio(8), nome, voz: !!r.voz });
        return this.#gravarEMudar();
      }
    }
    if (eu.dono) this.#tratarDono(c, r);
  }

  #tratarDono(c, r) {
    const nome = limpar(r.nome, MAX.nome), alvo = this.c.canais.find(x => x.id === r.canal);
    switch (r.t) {
      case 'grupo.renomear': if (nome) { this.c.grupo = nome; this.#gravarEMudar(); } return;
      case 'canal.renomear': if (nome && alvo) { alvo.nome = nome; this.#gravarEMudar(); } return;
      case 'canal.apagar': {
        if (!alvo) return;
        if (!alvo.voz && this.c.canais.filter(x => !x.voz).length === 1) return this.#mandar(c, { t: 'aviso', texto: 'Precisa sobrar pelo menos um canal de conversa.' });
        for (const a of this.#ausentes()) if (a.voz.canal === alvo.id) this.#esquecer(a.sid);
        for (const o of this.#todas()) if (o.voz?.canal === alvo.id) { delete o.voz; this.#guardar(o); }
        for (const l of [...this.sql.exec('SELECT j FROM mensagens WHERE canal = ?', alvo.id)]) this.#apagarArquivos(JSON.parse(l.j));
        this.sql.exec('DELETE FROM mensagens WHERE canal = ?', alvo.id);
        this.c.canais = this.c.canais.filter(x => x !== alvo);
        return this.#gravarEMudar();
      }
      case 'pessoa.remover': {
        const p = this.#pessoa(r.pessoa);
        if (!p || p.dono) return;
        this.c.pessoas = this.c.pessoas.filter(x => x !== p);
        if (p.foto) this.#apagarArquivo(p.foto);
        this.c.barrados = [...new Set([...this.c.barrados, ...(p.aparelhos ?? [])])];
        for (const a of this.#ausentes()) if (a.pessoa === p.id) this.#esquecer(a.sid);
        for (const o of this.#todas()) if (o.pessoa === p.id) { this.#mandar(o, { t: 'removido' }); this.#guardar({ ws: o.ws, sid: o.sid }); o.ws.close(1000); }
        this.c.livre = false;
        this.#conviteNovo();
        return this.#gravarEMudar();
      }
      case 'registro': return this.#mandar(c, { t: 'registro', linhas: [...this.sql.exec('SELECT em, texto FROM registro ORDER BY id DESC LIMIT 1000')].reverse() });
      case 'entrada': this.c.livre = !!r.livre; return this.#gravarEMudar();
      case 'perdoar': this.c.barrados = []; return this.#gravarEMudar();
      case 'convite.novo':
        this.c.segredo = sorteio(32);
        this.#conviteNovo();
        return this.#gravarEMudar();
    }
  }

  #conviteNovo() { this.c.convite = codigo(); this.#todos({ t: 'convite', convite: this.c.convite }); }

  #voz(c, r) {
    if (!r.canal) { if (c.voz) { delete c.voz; this.#guardar(c); this.#mudou(); } return; }
    if (!this.c.canais.some(x => x.id === r.canal && x.voz)) return;
    // A mesma pessoa em dois lugares daria eco: o último a entrar fica. Voltar de uma queda
    // não é entrar: se a voz passou para outro aparelho, ela continua lá.
    if (r.volta && this.#todas(c.ws).some(o => o.pessoa === c.pessoa && o.voz)) return this.#mandar(c, { t: 'voz.assumida' });
    for (const a of this.#ausentes()) if (a.pessoa === c.pessoa) this.#esquecer(a.sid);
    for (const o of this.#todas(c.ws)) if (o.pessoa === c.pessoa && o.voz) { delete o.voz; this.#guardar(o); this.#mandar(o, { t: 'voz.assumida' }); }
    this.#marcar(Date.now() + CALADO + 500);
    c.voz = { canal: r.canal, vez: String(r.vez ?? '').slice(0, 32), ...estado(r) };
    this.#guardar(c);
    this.#mudou();
  }

  #historico(c, r) {
    const antes = Number(r.antes) || 0;
    const ls = [...this.sql.exec('SELECT id, j FROM mensagens WHERE canal = ? AND id < ? ORDER BY id DESC LIMIT ?', r.canal, antes > 0 ? antes : Number.MAX_SAFE_INTEGER, PAGINA + 1)];
    this.#mandar(c, { t: 'historico', canal: r.canal, antes, mais: ls.length > PAGINA, mensagens: ls.slice(0, PAGINA).reverse().map(l => ({ id: l.id, ...JSON.parse(l.j) })) });
  }

  #mensagem(c, eu, r) {
    const texto = String(r.texto ?? '').toWellFormed().trim(), ids = Array.isArray(r.anexos) ? r.anexos : [];
    if (ids.length > MAX.anexos || [...texto].length > MAX.texto) return;
    if (!this.#usar(c.sid, 'fala', 8, 1.5)) return this.#mandar(c, { t: 'aviso', texto: 'Calma: mensagens demais em pouco tempo.' });
    const anexos = ids.map(id => this.#usarArquivo(eu, id)).filter(Boolean);
    if (!texto && !anexos.length) return;
    const m = { de: eu.id, nome: eu.nome, cor: eu.cor, em: Date.now(), ...(texto && { texto }), ...(anexos.length && { anexos }) };
    const { id } = this.sql.exec('INSERT INTO mensagens (canal, j) VALUES (?, ?) RETURNING id', r.canal, JSON.stringify(m)).one();
    this.#todos({ t: 'mensagem', canal: r.canal, mensagem: { id, ...m } });
  }

  #apagar(eu, r) {
    const l = [...this.sql.exec('SELECT j FROM mensagens WHERE canal = ? AND id = ?', String(r.canal), Number(r.id) || 0)][0];
    const m = l && JSON.parse(l.j);
    if (!m || m.de !== eu.id && !eu.dono) return;
    this.#apagarArquivos(m);
    this.sql.exec('DELETE FROM mensagens WHERE id = ?', Number(r.id));
    this.#todos({ t: 'apagada', canal: r.canal, id: Number(r.id) });
  }

  // ---- Arquivos ----

  #anexo(id) { const l = [...this.sql.exec('SELECT j FROM arquivos WHERE id = ?', String(id))][0]; return l && JSON.parse(l.j); }
  // usarArquivo entrega um arquivo que a própria pessoa mandou e que ainda não foi usado. Assim
  // ninguém apaga o de outro pondo-o numa mensagem sua.
  #usarArquivo(p, id) {
    const l = [...this.sql.exec('SELECT j FROM arquivos WHERE id = ? AND usado = 0', String(id))][0], { de, ...a } = l ? JSON.parse(l.j) : {};
    if (!l || de !== p.id) return null;
    this.sql.exec('UPDATE arquivos SET usado = 1 WHERE id = ?', a.id);
    return a;
  }

  // trocarFoto põe a foto da pessoa, já recortada pela página, e apaga a antiga.
  #trocarFoto(p, id) {
    if (id === (p.foto ?? '')) return true;
    if (id) { const a = this.#anexo(id); if (!a || a.tam > MAX.foto || !a.tipo.startsWith('image/') || !this.#usarArquivo(p, id)) return false; }
    if (p.foto) this.#apagarArquivo(p.foto);
    p.foto = id || undefined;
    return true;
  }
  #apagarArquivos(m) { for (const a of m.anexos ?? []) this.#apagarArquivo(a.id); }
  #apagarArquivo(id) { this.sql.exec('DELETE FROM partes WHERE arquivo = ?', id); this.sql.exec('DELETE FROM arquivos WHERE id = ?', id); }

  async #enviar(pedido, url) {
    if (pedido.method !== 'POST') return new Response('Não dá.', { status: 405 });
    const tk = await resumo(pedido.headers.get('X-Token') || '-'), diz = (s, status) => new Response(s, { status });
    const quem = this.c.pessoas.find(p => p.senhas?.includes(tk));
    if (!quem) return diz('Entre na sala de novo.', 401);
    const grande = () => diz(`O arquivo passa de ${MAX.arquivo / 1048576} MB.`, 413), previsto = Number(pedido.headers.get('Content-Length')) || 0;
    if (previsto > MAX.arquivo) return grande();
    // Envios que nunca viraram mensagem somem depois de um dia.
    for (const l of [...this.sql.exec('SELECT id FROM arquivos WHERE usado = 0 AND em < ?', Date.now() - 864e5)]) this.#apagarArquivo(l.id);
    const ocupado = this.sql.exec('SELECT COALESCE(SUM(tam), 0) AS s FROM arquivos').one().s, cheia = () => diz('O espaço para arquivos da sala acabou. Apague mensagens com arquivos antigos.', 507);
    if (ocupado + previsto > MAX.disco) return cheia();
    const id = sorteio(16);
    let nome = limpar((url.searchParams.get('nome') ?? '').replace(/[/\\:*?"<>|]/g, '_'), 120);
    if (!nome.replace(/[. ]/g, '')) nome = 'arquivo';
    const junta = new Uint8Array(PARTE);
    let n = 0, cheio = 0, tam = 0, tipo = '';
    const gravar = () => { if (!n) tipo = tipoPeloConteudo(junta.subarray(0, cheio)); this.sql.exec('INSERT INTO partes VALUES (?, ?, ?)', id, n++, junta.slice(0, cheio)); cheio = 0; };
    try {
      if (pedido.body) for await (let b of pedido.body) {
        tam += b.length;
        if (tam > MAX.arquivo) { this.#apagarArquivo(id); return grande(); }
        if (ocupado + tam > MAX.disco) { this.#apagarArquivo(id); return cheia(); }
        while (b.length) { const q = Math.min(b.length, PARTE - cheio); junta.set(b.subarray(0, q), cheio); cheio += q; b = b.subarray(q); if (cheio === PARTE) gravar(); }
      }
      if (cheio || !n) gravar();
    } catch (e) { this.#apagarArquivo(id); throw e; }
    const a = { id, nome, tipo, tam };
    this.sql.exec('INSERT INTO arquivos (id, j, tam, em) VALUES (?, ?, ?, ?)', id, JSON.stringify({ ...a, de: quem.id }), tam, Date.now());
    return Response.json(a);
  }

  #baixar(pedido, url) {
    const a = this.#anexo(url.pathname.split('/')[2]);
    if (!a) return new Response('Não encontrado.', { status: 404 });
    // Só mídia conhecida abre na página; o resto é sempre baixado.
    const abre = ABRE.has(a.tipo) && !url.searchParams.has('baixar');
    const h = { 'Content-Type': abre ? a.tipo : 'application/octet-stream', 'Content-Disposition': `${abre ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(a.nome).replace(/['()*]/g, x => '%' + x.charCodeAt(0).toString(16))}`,
      'Content-Security-Policy': "default-src 'none'; sandbox", 'Cache-Control': 'private, max-age=31536000, immutable', 'Accept-Ranges': 'bytes' };
    let ini = 0, fim = a.tam, status = 200;
    const f = /^bytes=(\d*)-(\d*)$/.exec(pedido.headers.get('Range') ?? '');
    if (f && (f[1] || f[2])) {
      if (f[1]) { ini = Number(f[1]); if (f[2]) fim = Math.min(a.tam, Number(f[2]) + 1); } else ini = Math.max(0, a.tam - Number(f[2]));
      if (ini >= fim) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${a.tam}` } });
      status = 206; h['Content-Range'] = `bytes ${ini}-${fim - 1}/${a.tam}`;
    }
    h['Content-Length'] = String(fim - ini);
    if (pedido.method === 'HEAD' || fim === ini) return new Response(null, { status, headers: h });
    let pos = ini;
    const corpo = new ReadableStream({ type: 'bytes', pull: q => {
      const n = Math.floor(pos / PARTE), l = [...this.sql.exec('SELECT dados FROM partes WHERE arquivo = ? AND n = ?', a.id, n)][0];
      if (!l) { q.error(new Error('apagado durante o envio')); return; }
      const b = new Uint8Array(l.dados).slice(pos - n * PARTE, Math.min(PARTE, fim - n * PARTE));
      pos += b.length;
      q.enqueue(b);
      if (pos >= fim) q.close();
    } });
    return new Response(corpo, { status, headers: h });
  }
}
