// Mede a tela de ponta a ponta, segundo a segundo: tamanho, quadros, Mbps, o que segura, a voz e o processador.
// Quem mostra e quem assiste ficam em navegadores separados. Com MBPS, um relé UDP no meio faz o papel de
// uma internet limitada, com o envio dividido entre todos que assistem, como numa casa de verdade.
// Não aprova nem reprova: o número depende do PC. Serve para comparar antes e depois de uma mudança,
// na mesma máquina e sossegada (veja "resto da máquina" no fim).
//   Q=jogo N=1 SEG=20 MBPS=0 MS=0 PERDA=0 MUDA=2:1,7:30 ANTES=4000 CENA=cena.y4m RESUMO=1 DIARIO=1 node testes/medir-tela.js
//   N quantos assistem, MS atraso de ida, MUDA segundo:Mbps para fingir um tropeço da internet, ANTES ms na voz antes da tela.
// A tela de mentira do navegador é fácil demais de comprimir. Uma cena parecida com jogo, de 3 s em volta:
//   ffmpeg -f lavfi -i "nullsrc=s=120x68:r=1:d=1,geq=lum='random(1)*255':cb='random(2)*80+88':cr='random(3)*80+88',scale=2880:1620:flags=bicubic,format=yuv420p" -frames:v 1 chao.png
//   ffmpeg -loop 1 -framerate 60 -i chao.png -t 3 -vf "crop=1920:1080:x='480+150*sin(2*PI*n/180)':y='270+75*sin(4*PI*n/180)',format=yuv420p" -r 60 -f yuv4mpegpipe cena.y4m
const dgram = require('dgram'), path = require('path'), { chromium } = require('playwright'), { teste, ate, dorme, pessoa, preencher, dentro, voz, mostrarTela } = require('./comum.js');
const V = process.env, Q = V.Q || 'jogo', N = Number(V.N || 1), SEG = Number(V.SEG || 20);
let mbps = Number(V.MBPS || 0); const atraso = Number(V.MS || 0), perda = Number(V.PERDA || 0), FILA = Number(V.FILA || 200), RELE = mbps || atraso || perda || V.MUDA;

// ---- Relé ----
const casas = new Map(), espera = []; let livre = 0, jogados = 0, passou = 0;
function casa(ip, porta, dono) { // um lugar no relé que repassa para ip:porta
  const k = ip + ':' + porta;
  if (!casas.has(k)) casas.set(k, new Promise(pronto => {
    const s = dgram.createSocket({ type: 'udp4', recvBufferSize: 4 << 20, sendBufferSize: 4 << 20 }), c = { s, ip, porta, dono };
    s.on('error', () => {}).on('message', async (m, de) => {
      const origem = await casa(de.address, de.port, dono === 'a' ? 'b' : 'a'), agora = performance.now();
      let sai = agora;
      if (dono === 'b' && mbps) { // sobe de quem mostra
        sai = Math.max(agora, livre) + (m.length + 28) * 8 / mbps / 1000;
        if (sai - agora > FILA || Math.random() < perda) { jogados++; return; }
        livre = sai;
      } else if (Math.random() < perda) return;
      passou++;
      const item = { em: sai + atraso, m, origem, c };
      if (!RELE) origem.s.send(m, c.porta, c.ip);
      else { let i = espera.length; while (i && espera[i - 1].em > item.em) i--; espera.splice(i, 0, item); }
    });
    s.bind(0, '0.0.0.0', () => { c.minha = s.address().port; pronto(c); });
  }));
  return casas.get(k);
}
const girar = () => { const t = performance.now(); let i = 0; while (i < espera.length && espera[i].em <= t) { const { m, origem, c } = espera[i++]; origem.s.send(m, c.porta, c.ip); } espera.splice(0, i); };
const giro = RELE && setInterval(girar, 1);
// Na página: troca o endereço do outro lado pelo do relé.
const desviar = () => {
  const P = RTCPeerConnection.prototype, por = P.addIceCandidate, desc = P.setRemoteDescription;
  P.addIceCandidate = async function (c) {
    const p = c?.candidate?.split(' ');
    if (!p || p.length < 8) return por.call(this, c);
    if (p[2].toLowerCase() !== 'udp' || p[4].includes(':')) return;
    p[5] = await __rele(p[4], Number(p[5]));
    return por.call(this, { ...(c.toJSON?.() ?? c), candidate: p.join(' ') });
  };
  P.setRemoteDescription = function (d) { return desc.call(this, { type: d.type, sdp: d.sdp.replace(/a=candidate:.*\r\n/g, '') }); };
};

// ---- Medição ----
const mandando = () => Promise.all([...concordo.voz.pares.values()].map(async par => {
  const o = {}, s = await par.pc.getStats();
  s.forEach(x => {
    if (x.type === 'outbound-rtp' && x.kind === 'video' && x.active !== false && par.saidas.telaV?.mid === x.mid) Object.assign(o, { l: x.frameWidth, a: x.frameHeight, fps: x.framesPerSecond ?? 0, segura: x.qualityLimitationReason, cod: x.encoderImplementation, alvo: +(x.targetBitrate / 1e6).toFixed(1), bytes: x.bytesSent, tenc: x.totalEncodeTime, qenc: x.framesEncoded, codec: s.get(x.codecId)?.mimeType.slice(6), qp: x.qpSum });
    if (x.type === 'candidate-pair' && x.nominated) Object.assign(o, { cabe: +(x.availableOutgoingBitrate / 1e6).toFixed(1), rtt: Math.round(x.currentRoundTripTime * 1000) });
    if (x.type === 'media-source' && x.kind === 'video') o.captura = x.framesPerSecond;
  });
  return o;
}));
const chegando = () => Promise.all([...concordo.voz.pares.values()].filter(par => par.nome === 'Paulo').map(async par => {
  const o = {}; (await par.pc.getStats()).forEach(x => {
    if (x.type !== 'inbound-rtp') return;
    if (x.kind === 'video' && x.framesDecoded) Object.assign(o, { l: x.frameWidth, a: x.frameHeight, fps: x.framesPerSecond ?? 0, dec: x.framesDecoded, congelou: x.freezeCount, congelado: x.totalFreezesDuration, pulou: x.framesDropped, perdidos: x.packetsLost, tdec: x.totalDecodeTime });
    if (x.kind === 'audio' && x.trackIdentifier === par.fluxo('mic')?.getAudioTracks()[0].id) Object.assign(o, { som: x.totalSamplesReceived, furo: x.concealedSamples - (x.silentConcealedSamples ?? 0), somPerdido: x.packetsLost });
  }); return o;
}));
const cpu = async cdp => { const o = {}; for (const p of (await cdp.send('SystemInfo.getProcessInfo')).processInfo) o[p.type] = (o[p.type] ?? 0) + p.cpuTime; return o; };
const maquina = () => { const c = require('fs').readFileSync('/proc/stat', 'utf8').split('\n')[0].split(/ +/).slice(1).map(Number); return (c.reduce((a, b) => a + b, 0) - c[3] - c[4]) / 100; };
const soma = o => Object.values(o).reduce((a, b) => a + b, 0);
const gasto = (a, b, s) => Object.keys(b).map(k => `${k} ${Math.round((b[k] - (a[k] ?? 0)) / s * 100)}%`).join(', ');

teste(async ({ servidor }) => {
  const s = await servidor(), args = ['--use-fake-ui-for-media-stream', '--disable-features=WebRtcHideLocalIpsWithMdns', '--autoplay-policy=no-user-gesture-required'];
  const cena = V.CENA && ['--use-fake-device-for-media-stream', '--use-file-for-fake-video-capture=' + path.resolve(V.CENA)];
  const ba = await chromium.launch({ args: [...args, ...(cena || ['--use-fake-device-for-media-stream=display-media-type=monitor,fps=60'])] }), bb = await chromium.launch({ args: [...args, '--use-fake-device-for-media-stream'] });
  const entrar = async (b, dono, url, nome) => {
    const p = await pessoa(b, 'about:blank'), c = p.context();
    await c.exposeFunction('__rele', async (ip, porta) => (await casa(ip, porta, dono === 'a' ? 'b' : 'a')).minha);
    if (RELE) await c.addInitScript(desviar);
    if (cena && dono === 'a') await c.addInitScript(() => { navigator.mediaDevices.getDisplayMedia = async o => { const f = await navigator.mediaDevices.getUserMedia({ video: { width: 1920, height: 1080, frameRate: 60 } }); await f.getVideoTracks()[0].applyConstraints(o.video); return f; }; });
    await p.goto(url); await preencher(p, nome); await dentro(p);
    return p;
  };
  const a = await entrar(ba, 'a', s.dono, 'Paulo'), vs = [];
  for (let i = 0; i < N; i++) vs.push(await entrar(bb, 'b', s.link, 'Amigo' + i));
  for (const p of [a, ...vs]) await voz(p);
  if (!await ate(() => a.evaluate(N => concordo.voz.pares.size === N && [...concordo.voz.pares.values()].every(x => x.pc.connectionState === 'connected'), N), 20000)) throw new Error('não ligou');
  await dorme(Number(V.ANTES || 3000));
  const ca = await ba.newBrowserCDPSession(), cb = await bb.newBrowserCDPSession();
  await mostrarTela(a, Q);
  const t0 = performance.now(); for (const p of vs) await p.click('text=Assistir');
  let am = await a.evaluate(mandando), va = (await Promise.all(vs.map(p => p.evaluate(chegando)))).map(x => x[0]); const linhas = [], som0 = va; let cheio = null, meio, g0a, g0b, mq;
  for (let i = 1; i <= SEG; i++) {
    await dorme(Math.max(0, t0 + i * 1000 - performance.now()));
    if (V.MUDA) for (const m of V.MUDA.split(',')) { const [t, v] = m.split(':').map(Number); if (t === i) { mbps = v; console.log(`   -- envio agora em ${v} Mbps`); } }
    const m = await a.evaluate(mandando), v = (await Promise.all(vs.map(p => p.evaluate(chegando)))).map(x => x[0]);
    if (i === Math.ceil(SEG / 2)) { meio = performance.now(); g0a = await cpu(ca); g0b = await cpu(cb); mq = maquina(); }
    const min = Math.min(...v.map(x => x.a ?? 0)); if (cheio === null && min >= 1080) cheio = i;
    const l = { i, manda: m.map((x, j) => `${x.l}x${x.a}@${x.fps} ${(((x.bytes ?? 0) - (am[j]?.bytes ?? 0)) * 8 / 1e6).toFixed(1)}/${x.alvo}/${x.cabe}Mb ${x.segura?.slice(0, 4)} ${x.codec} ${x.cod} ${((x.tenc - (am[j]?.tenc ?? 0)) / Math.max(1, x.qenc - (am[j]?.qenc ?? 0)) * 1000).toFixed(1)}ms qp${Math.round((x.qp - (am[j]?.qp ?? 0)) / Math.max(1, x.qenc - (am[j]?.qenc ?? 0)))} cap${Math.round(x.captura)} rtt${x.rtt}`),
      chega: v.map((x, j) => ({ a: x.a ?? 0, fps: (x.dec ?? 0) - (va[j].dec ?? 0), congela: +((x.congelado ?? 0) - (va[j].congelado ?? 0)).toFixed(2), furo: +(100 * (x.furo - va[j].furo) / Math.max(1, x.som - va[j].som)).toFixed(1) })) };
    l.alt = m.map(x => x.a); linhas.push(l); am = m; va = v;
    if (!V.RESUMO) console.log(String(i).padStart(2), l.manda.join(' | '), ' ->', l.chega.map(x => `${x.a}p ${x.fps}q${x.congela ? ' parou' + x.congela : ''}${x.furo ? ' voz' + x.furo + '%' : ''}`).join(' | '));
  }
  const seg = (performance.now() - meio) / 1000, corte = Math.floor(SEG / 2), media = (f, q = linhas.slice(corte)) => +(q.reduce((t, l) => t + l.chega.reduce((u, x) => u + f(x), 0) / l.chega.length, 0) / q.length).toFixed(1), em = t => linhas[t - 1] ? Math.min(...linhas[t - 1].chega.map(x => x.a)) : '-';
  console.log(`${Q} N=${N}${V.MBPS || V.MUDA ? ` envio=${V.MUDA || V.MBPS}Mb ida=${atraso}ms` : ''}${perda ? ` perda=${perda}` : ''} | 1080p em ${cheio ?? 'nunca'} s | linhas em 2/4/9 s: ${em(2)}/${em(4)}/${em(9)} | 1a metade: ${media(x => x.a, linhas.slice(1, corte))}p ${media(x => x.fps, linhas.slice(1, corte))} q/s | 2a: ${media(x => x.a)}p ${media(x => x.fps)} q/s | trocas de tamanho ${linhas.reduce((t, l, i) => t + (i ? l.alt.filter((a, j) => a !== linhas[i - 1].alt[j]).length : 0), 0)} | parado ${va.map(x => (x.congelado ?? 0).toFixed(1)).join('/')} s | voz furada ${va.map((x, i) => (100 * (x.furo - som0[i].furo) / (x.som - som0[i].som)).toFixed(2)).join('/')}% (pior seg ${Math.max(...linhas.flatMap(l => l.chega.map(x => x.furo)))}%)${RELE ? ` | relé jogou fora ${jogados} de ${jogados + passou}` : ''}`);
  const g1a = await cpu(ca), g1b = await cpu(cb), outros = (maquina() - mq - (soma(g1a) - soma(g0a)) - (soma(g1b) - soma(g0b))) / seg;
  console.log(`   processador (100% = 1 núcleo): quem mostra [${gasto(g0a, g1a, seg)}] quem assiste [${gasto(g0b, g1b, seg)}] resto da máquina ${Math.round(outros * 100)}%`);
  if (V.DIARIO) for (const [n, p] of [['mostra', a], ['assiste', vs[0]]]) console.log(`   registro de quem ${n}:\n` + await p.evaluate(async () => { dispatchEvent(new Event('pagehide')); return JSON.parse(localStorage.getItem('resenha.diario') ?? '[]').map(l => '      ' + l[1]).join('\n'); }));
  clearInterval(giro); await ba.close(); await bb.close();
}, { tela: null, limite: 280 });
