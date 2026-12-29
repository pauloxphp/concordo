// Voz, câmera e tela vão direto de um navegador para o outro (WebRTC), já
// criptografados. O servidor só ajuda os dois lados a se acharem.
import { guarda } from './base.js';
import { anota } from './diario.js';
import { FILTROS, filtrar } from './ruido.js';

export const QUALIDADES = {
  jogo: { nome: 'Jogo e vídeo', detalhe: '1080p, 60 quadros. Pede internet boa e PC com folga.', l: 1920, a: 1080, fps: 60, kbps: 8000, dica: 'motion', prefere: 'maintain-framerate', codec: 'video/H264' },
  fluido: { nome: 'Fluido', detalhe: '720p, 60 quadros. Mais leve para quem joga e transmite no mesmo PC.', l: 1280, a: 720, fps: 60, kbps: 5000, dica: 'motion', prefere: 'maintain-framerate', codec: 'video/H264' },
  leve: { nome: 'Leve', detalhe: '720p, 30 quadros. Para internet mais fraca ou muita gente assistindo.', l: 1280, a: 720, fps: 30, kbps: 2500, dica: 'motion', prefere: 'balanced', codec: 'video/H264' },
  texto: { nome: 'Texto e código', detalhe: 'Letras nítidas, até 1440p, menos quadros.', l: 2560, a: 1440, fps: 15, kbps: 4000, dica: 'detail', prefere: 'maintain-resolution', codec: 'video/VP9' },
};

// Quando a placa de vídeo faz a conta, o jogo não perde quadros. H264 vem primeiro porque quase
// toda placa faz e todo navegador entende; os outros só entram se a placa dos dois lados der conta.
const CODECS = ['video/H264', 'video/H265', 'video/AV1', 'video/VP9'];
let faz = [], abre = []; // o que a placa deste PC faz e abre em 1080p60
async function pelaPlaca(como, codecs) {
  const q = QUALIDADES.jogo, bons = new Set();
  await Promise.all((codecs ?? []).filter(c => CODECS.includes(c.mimeType)).map(async c => {
    const r = await navigator.mediaCapabilities[como]({ type: 'webrtc', video: { contentType: `${c.mimeType};${c.sdpFmtpLine ?? ''}`, width: q.l, height: q.a, framerate: q.fps, bitrate: q.kbps * 1000 } });
    if (r.supported && r.smooth && r.powerEfficient) bons.add(c.mimeType);
  }));
  return [...bons];
}
async function conhecerPlaca() {
  try {
    [faz, abre] = await Promise.all([pelaPlaca('encodingInfo', RTCRtpSender.getCapabilities('video')?.codecs), pelaPlaca('decodingInfo', RTCRtpReceiver.getCapabilities('video')?.codecs)]);
    const nomes = l => l.map(c => c.slice(6)).join(', ') || 'nada';
    anota(`placa de vídeo: faz ${nomes(faz)}, abre ${nomes(abre)}`);
  } catch (e) { anota(`placa de vídeo: não deu para saber (${e.message})`); }
}
const melhorCodec = (q, outro) => q.dica !== 'motion' || faz.includes(q.codec) ? q.codec : CODECS.find(c => faz.includes(c) && outro.includes(c)) ?? q.codec;

let soNos = true; // se só o Regulador mexe no tamanho; navegador antigo não aceita, e aí os dois mexem
const CHAVES_TELA = ['telaV', 'telaA'];
const ESPERE_VOLTA = 20000; // quanto uma ligação direta sobrevive sem a sala confirmar a pessoa
const sorteio = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');

// Regulador escolhe o tamanho da tela que cada pessoa recebe. Quando a internet ou o PC não dá
// conta, o navegador segura o tamanho e joga quadros fora, e a tela parece travar. Aqui o
// tamanho cede primeiro e os quadros ficam. Descer é rápido. Subir espera, e espera o dobro
// depois de cada subida que não se sustentou, para não ficar indo e voltando.
class Regulador {
  degrau = 0; motivo = ''; // o que segura: 'internet', 'pc', 'cena' (movimento demais para o tamanho) ou nada
  #causa = ''; #lados = ''; #degraus = [0]; #ruim = 0; #bom = 0; #calma = 0; #espera = 1; #subiu = 0;

  constructor(q, l, a, cabe) { this.q = q; this.#medir(l, a); this.degrau = this.#queCabe(cabe); }

  // Os degraus são contados em pontos, para servir também a janelas e telas largas.
  #medir(l, a) {
    if (!l || !a || this.#lados === l + 'x' + a) return false;
    this.#lados = l + 'x' + a;
    this.#degraus = [l * a, ...[900, 720, 540, 360].map(x => x * x * 16 / 9).filter(x => x < l * a * 0.9)];
    this.degrau = Math.min(this.degrau, this.#degraus.length - 1);
    return true;
  }
  // kbps para não perder quadros numa cena movimentada. Medido: tela menor pede mais por ponto.
  #pede(d) { return 6000 * (this.#degraus[d] / (1920 * 1080)) ** 0.65 * this.q.fps / 60; }
  #queCabe(cabe) { let d = 0; while (d < this.#degraus.length - 1 && cabe < this.#pede(d)) d++; return d; }

  // dividir encolhe antes de sofrer, quando a conta é do processador e chega mais gente para ver.
  dividir(pontos) {
    const d = this.degrau;
    while (this.degrau < this.#degraus.length - 1 && this.#degraus[this.degrau] * this.q.fps > pontos * 1.15) { this.degrau++; this.motivo = 'pc'; }
    return this.degrau !== d;
  }

  get escala() { return Math.max(1, Math.sqrt(this.#degraus[0] / this.#degraus[this.degrau])); }
  get cheio() { return this.#pede(0); }
  // Quem segura é a internet? Então o teto fica folgado, senão o navegador nem testaria se ela melhorou.
  get kbps() { return Math.round(Math.min(this.q.kbps, Math.max(this.motivo === 'internet' ? 4000 : 0, this.#degraus[this.degrau] * this.q.fps * 0.16 / 1000))); }

  // passo recebe a medida do último segundo e diz se o tamanho mudou.
  passo({ cl, ca, cabe, fps, captura, ms, qp, placa }) {
    if (this.#medir(cl, ca)) return true; // a janela mostrada mudou de tamanho
    if (this.#calma > 0) { this.#calma--; return false; }
    const alvo = Math.min(this.q.fps, captura ?? 0), d = this.degrau, fim = this.#degraus.length - 1;
    const falta = alvo >= 15 && fps < alvo * 0.85, aperto = cabe < this.#pede(d) * 0.6;
    if (falta || aperto || qp > 36) { // qp é o quanto o codificador está espremendo a imagem; de 37 para cima ela vira borrão
      const causa = aperto || cabe < this.q.kbps * 0.8 && (qp > 36 || !placa && ms * alvo < 700) ? 'internet' : qp > 36 ? 'cena' : 'pc';
      if (causa !== this.#causa) this.#ruim = 0;
      this.#causa = causa; this.#bom = 0;
      this.#ruim += falta && fps < alvo * 0.4 ? 3 : aperto || fps < alvo * 0.6 ? 1.5 : 1;
    } else { this.#ruim = 0; this.#bom++; }
    if (this.#ruim >= 3) this.motivo = this.#causa;
    else if (d === 0 && this.#bom >= 3) this.motivo = '';
    if (this.#ruim >= 3 && d < fim) {
      // Se só passa metade dos quadros, um degrau não resolve: desce dois.
      let novo = Math.max(d + 1, aperto ? this.#queCabe(cabe) : 0);
      if (falta && novo < d + 2 && novo < fim && this.#degraus[novo] / this.#degraus[d] > (fps / alvo) ** 1.4 * 1.2) novo++;
      this.#espera = this.#subiu && Date.now() - this.#subiu < 30000 ? Math.min(120, this.#espera * 2) : Math.max(5, this.#espera);
      return this.#ir(Math.min(fim, novo));
    }
    if (this.#subiu && Date.now() - this.#subiu > 60000) { this.#subiu = 0; this.#espera = 5; }
    const voltou = this.motivo === 'internet' && this.#espera <= 5 && cabe >= this.#pede(0); // era a internet, e ela já dá para tudo
    if (d === 0 || this.#bom < (voltou ? 2 : this.#espera)) return false;
    if (cabe < this.#pede(d - 1)) { this.motivo = 'internet'; return false; }
    // Cada degrau acima espreme a imagem uns 3 pontos a mais, medido no mesmo envio.
    const aguenta = x => qp + 3 * (d - x) <= 34 && (placa || alvo < 15 || ms * (this.#degraus[x] / this.#degraus[d]) ** 0.35 * alvo < 980);
    // Enquanto nada deu errado, pula direto para o maior que cabe.
    let novo = this.#espera === 1 || voltou ? this.#queCabe(cabe) : d - 1;
    while (novo < d && !aguenta(novo)) novo++;
    if (novo === d) return false;
    this.#subiu = Date.now();
    return this.#ir(novo);
  }
  #ir(d) { this.degrau = d; this.#ruim = this.#bom = 0; this.#calma = 2; return true; }
}

// Par é a ligação com uma pessoa do canal.
class Par {
  constructor(voz, sid, vez) {
    this.voz = voz; this.sid = sid; this.vez = vez; this.sumiu = 0; this.estado = 'new'; this.desde = Date.now();
    this.inicia = voz.sid > sid; // um lado liga, o outro atende; quem atende cede se os dois falarem juntos
    this.comecou = false; this.ofertando = false; this.ignorando = false;
    this.saidas = {}; this.ajustes = {}; this.rotulos = {}; this.fluxos = new Map();
    this.fila = Promise.resolve(); this.falhas = 0; this.ms = null; this.assisto = false; this.assistido = false;
    this.som = new Audio(); this.som.autoplay = true;
    const pc = this.pc = new RTCPeerConnection({ iceServers: voz.ice, bundlePolicy: 'max-bundle' });
    pc.onicecandidate = e => { if (e.candidate) this.sinal({ c: e.candidate }); };
    pc.onnegotiationneeded = () => this.ofertar();
    pc.ontrack = e => this.chegou(e);
    pc.onconnectionstatechange = () => this.mudouLigacao();
    if (this.inicia) { this.comecou = true; this.publicar(); }
  }

  get nome() { return this.voz.nomeDe?.(this.pessoa) ?? this.sid.slice(0, 4); }

  sinal(d) { this.voz.mandarSinal({ para: this.sid, d: { ...d, sua: this.vez } }); }

  // Rótulos dizem ao outro lado o que é cada fluxo (microfone, câmera ou tela).
  descrever() {
    const rotulos = {};
    for (const [tipo, f] of Object.entries(this.voz.locais)) if (f) rotulos[f.id] = tipo;
    const { type, sdp } = this.pc.localDescription;
    // Avisa que aceitamos som estéreo: sem isso a tela chega em mono.
    this.sinal({ desc: { type, sdp: sdp.replace(/(a=fmtp:\d+ .*useinbandfec=1.*)/g, '$1;stereo=1;sprop-stereo=1') }, rotulos });
  }

  async ofertar() {
    if (!this.comecou || this.pc.signalingState === 'closed') return;
    try {
      this.ofertando = true;
      await this.pc.setLocalDescription();
      this.descrever();
    } catch (e) { console.warn('oferta', e); } finally { this.ofertando = false; }
  }

  receber(d) { this.fila = this.fila.then(() => this.#receber(d)).catch(e => console.warn('sinal', e)); }

  async #receber({ desc, rotulos, c, assistir, abre: dele, reiniciar, tchau }) {
    const pc = this.pc;
    if (pc.signalingState === 'closed') return;
    if (tchau) { this.voz.foi(this.sid); return; }
    if (reiniciar) { pc.restartIce(); return; }
    if (assistir !== undefined) { this.abreDele = Array.isArray(dele) ? dele : []; this.assistido = !!assistir; await this.publicarTela(); this.voz.avisar(); return; }
    if (desc) {
      const choque = desc.type === 'offer' && (this.ofertando || pc.signalingState !== 'stable');
      this.ignorando = this.inicia && choque;
      if (this.ignorando) return;
      Object.assign(this.rotulos, rotulos);
      await pc.setRemoteDescription({ type: desc.type, sdp: this.comTeto(desc.sdp) });
      if (desc.type === 'offer') {
        if (!this.comecou) { this.comecou = true; await this.publicar(); }
        await pc.setLocalDescription();
        this.descrever();
      }
      this.aplicarAjustes();
      this.voz.avisar();
    } else if (c) {
      try { await pc.addIceCandidate(c); } catch (e) { if (!this.ignorando) throw e; }
    }
  }

  // O navegador só experimenta a internet até uns 5 Mbps e depois sobe bem devagar. Com um teto
  // escrito aqui, ele faz um teste curto até esse teto assim que a tela começa, e o teste não
  // atrapalha a voz. O número vale para quem manda, por isso entra na descrição que chega.
  comTeto(sdp) { return this.regua && this.teto ? sdp.replace(/(a=fmtp:\d+ .*(?:profile-level-id|profile-id|level-idx)=.*)/g, `$1;x-google-max-bitrate=${this.teto}`) : sdp; }

  // Depois de um tropeço da internet, o navegador ficaria minutos mandando pouco, mesmo com a
  // internet boa de novo. Um teto um pouco maior faz ele testar outra vez. Se o teste não achar
  // mais espaço, a internet é essa mesmo, e o próximo teste demora o dobro.
  empurrar({ cabe, perda = 0, em, rtt }) {
    const e = this.empurrao ??= { cabe, em, espera: 3000, rtt, testou: 0 };
    e.rtt = Math.min(e.rtt, rtt);
    const calmo = perda <= 2 && rtt <= e.rtt * 1.5 + 25 && this.pc.signalingState === 'stable' && this.voz.rede.ligada, todo = this.regua.q.kbps * 1.25;
    if (calmo && this.teto && this.teto < todo && cabe > this.teto * 0.9 && em - e.em > 500) { this.teto = todo; this.ofertar(); } // passou no primeiro, faz o segundo
    const largo = cabe > 8500 ? true : cabe < 5000 && this.regua.motivo === 'internet' ? false : null; // lembra para a próxima tela começar direto no teste maior
    if (largo !== null && largo !== guarda.ler('largo', false)) guarda.por('largo', largo);
    if (cabe >= this.regua.cheio) { Object.assign(e, { cabe, em, espera: 3000 }); return; }
    if (cabe > e.cabe * 1.25) { if (em - e.testou < 4000) e.espera = 3000; e.cabe = cabe; e.em = em; return; } // subindo sozinha, ou porque o teste deu certo
    if (cabe < e.cabe * 0.8) { if (cabe < e.cabe / 2) e.espera = 3000; e.cabe = cabe; e.em = em; }
    if (em - e.em < e.espera || !calmo || this.regua.motivo === 'pc') return;
    e.em = e.testou = em; e.espera = Math.min(120000, e.espera * 2);
    this.teto = Math.max(this.teto, todo) + 1; this.ofertar();
  }

  // ---- O que mandamos ----

  async publicar() {
    const { mic, camera } = this.voz.locais;
    if (mic) await this.por('mic', mic.getAudioTracks()[0], mic, { kbps: 64 });
    else if (this.inicia) this.pc.addTransceiver('audio', { direction: 'recvonly' }); // só ouvinte
    if (camera) await this.por('camera', camera.getVideoTracks()[0], camera, { kbps: 1500 });
    await this.publicarTela();
  }

  async publicarTela() {
    const f = this.voz.locais.tela;
    const [v, a] = this.assistido && f ? [f.getVideoTracks()[0], f.getAudioTracks()[0]] : [];
    const q = QUALIDADES[this.voz.qualidade];
    if (v) {
      if (this.regua?.faixa !== v) {
        const { width, height } = v.getSettings(), livre = this.cabe > 4500; // passou do primeiro teste do navegador: cabe mais que isso
        this.regua = q.dica === 'motion' ? new Regulador(q, width || q.l, height || q.a, livre ? q.kbps : this.cabe || 3600) : { escala: 1, kbps: q.kbps };
        this.regua.faixa = v; this.antes = this.empurrao = null;
        this.teto = livre || !this.cabe ? Math.min(guarda.ler('largo', false) ? 10000 : 7000, q.kbps * 1.25) : 0; // internet que já se mostrou fraca não leva teste
        this.voz.dividirPC();
      }
      await this.por('telaV', v, f, { regua: this.regua, fps: q.fps, prefere: q.prefere }, melhorCodec(q, this.abreDele ?? []));
    } else { this.regua = this.tela = null; await this.tirar('telaV'); }
    if (a) await this.por('telaA', a, f, { kbps: 192 }); else await this.tirar('telaA');
  }

  async por(chave, faixa, fluxo, ajuste, codec) {
    let tr = this.saidas[chave];
    this.ajustes[chave] = ajuste;
    if (tr) {
      if (tr.sender.track !== faixa) await tr.sender.replaceTrack(faixa);
      tr.sender.setStreams?.(fluxo);
      if (!tr.direction.startsWith('send')) tr.direction = tr.direction === 'recvonly' ? 'sendrecv' : 'sendonly';
    } else {
      const s = this.pc.addTrack(faixa, fluxo);
      tr = this.saidas[chave] = this.pc.getTransceivers().find(t => t.sender === s);
    }
    if (codec && tr.setCodecPreferences) {
      const todos = RTCRtpReceiver.getCapabilities('video')?.codecs ?? [];
      const da = todos.filter(x => x.mimeType.toLowerCase() === codec.toLowerCase());
      if (da.length) try { tr.setCodecPreferences([...da, ...todos.filter(x => !da.includes(x))]); } catch { /* fica o padrão */ }
    }
    this.aplicarAjustes();
  }

  async tirar(chave) {
    const tr = this.saidas[chave];
    if (!tr || !tr.sender.track) return;
    await tr.sender.replaceTrack(null);
    tr.direction = tr.direction === 'sendrecv' ? 'recvonly' : 'inactive';
  }

  aplicarAjustes() {
    for (const [k, tr] of Object.entries(this.saidas)) {
      const p = tr.sender.getParameters(), a = this.ajustes[k];
      if (!tr.sender.track || !p.encodings?.length) continue;
      p.encodings[0].maxBitrate = (a.regua?.kbps ?? a.kbps) * 1000;
      if (a.regua) p.encodings[0].scaleResolutionDownBy = a.regua.escala;
      if (a.fps) p.encodings[0].maxFramerate = a.fps;
      if (a.prefere) p.degradationPreference = a.regua?.passo && soNos ? 'maintain-framerate-and-resolution' : a.prefere;
      if (k === 'mic') p.encodings[0].priority = p.encodings[0].networkPriority = 'high'; // a voz passa na frente da tela
      tr.sender.setParameters(p).catch(e => { if (e instanceof TypeError && soNos) { soNos = false; this.aplicarAjustes(); } /* senão, tenta de novo na próxima troca */ });
    }
  }

  // ---- O que recebemos ----

  chegou(e) {
    const f = e.streams[0];
    if (!f) return;
    this.fluxos.set(f.id, f);
    f.onremovetrack = () => { if (!f.getTracks().length) this.fluxos.delete(f.id); this.ligarSom(); this.voz.avisar(); };
    e.track.onunmute = e.track.onmute = () => this.voz.avisar();
    this.ligarSom();
    this.voz.avisar();
  }

  fluxo(tipo) {
    for (const f of this.fluxos.values()) if (this.rotulos[f.id] === tipo && f.getTracks().length) return f;
    return null;
  }

  ligarSom() {
    const f = this.fluxo('mic');
    if (this.som.srcObject === f) return;
    this.som.srcObject = f;
    if (f) { this.som.play().catch(() => this.voz.dispatchEvent(new Event('bloqueado'))); this.voz.ouvir(this.sid, f); }
  }

  assistir(ligado) { this.assisto = ligado; this.sinal({ assistir: ligado, abre }); this.voz.avisar(); }

  mudouLigacao() {
    const e = this.pc.connectionState;
    if (e !== this.estado) {
      const s = ((Date.now() - this.desde) / 1000).toFixed(1);
      if (e === 'connected') { anota(`voz com ${this.nome}: ligada em ${s} s`); setTimeout(() => this.caminho(), 1500); }
      else if (e === 'disconnected' || e === 'failed') anota(`voz com ${this.nome}: ${e === 'failed' ? 'caiu de vez' : 'falhando'} depois de ${s} s`);
      if (e !== 'connecting') this.desde = Date.now();
      this.estado = e;
    }
    if (e === 'connected') { this.falhas = 0; this.ligarSom(); this.aplicarAjustes(); }
    // Não espera o navegador desistir, o que leva meio minuto: procura outro caminho logo.
    if (e === 'disconnected') setTimeout(() => this.reiniciar(), 2500);
    if (e === 'failed') setTimeout(() => this.reiniciar(), Math.min(8000, 1000 * this.falhas++));
    this.voz.avisar();
  }

  reiniciar() {
    if (this.sumiu || !['disconnected', 'failed'].includes(this.pc.connectionState)) return;
    anota(`voz com ${this.nome}: procurando outro caminho`);
    this.pc.restartIce();
    if (!this.inicia) this.sinal({ reiniciar: true });
    setTimeout(() => this.reiniciar(), 9000);
  }

  // Uma oferta que se perdeu numa queda deixaria este lado esperando para sempre.
  async destravar() {
    if (this.pc.signalingState !== 'have-local-offer') { this.ofertou = 0; return; }
    this.ofertou ||= Date.now();
    if (Date.now() - this.ofertou < 8000) return;
    this.ofertou = 0;
    anota(`voz com ${this.nome}: repetindo o pedido de ligação`);
    this.descrever();
  }

  // caminho diz como os dois PCs se acharam, sem revelar endereços.
  async caminho() {
    if (this.pc.connectionState !== 'connected') return;
    const s = await this.pc.getStats(), por = new Map();
    s.forEach(r => por.set(r.id, r));
    s.forEach(r => { if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded') { const l = por.get(r.localCandidateId), o = por.get(r.remoteCandidateId); anota(`voz com ${this.nome}: caminho ${l?.candidateType}/${o?.candidateType} por ${l?.protocol}, ${Math.round(r.currentRoundTripTime * 1000)} ms`); } });
  }

  // medir roda a cada 3 s: a rede, a voz e a tela que chegam.
  async medir() {
    if (this.pc.connectionState !== 'connected') { this.ms = null; this.vista = null; return; }
    const s = await this.pc.getStats(), em = performance.now(), video = this.fluxo('tela')?.getVideoTracks()[0], tela = this.assisto && video?.id, mic = this.fluxo('mic')?.getAudioTracks()[0]?.id;
    let vista = null;
    s.forEach(r => {
      if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded' && r.currentRoundTripTime != null) { this.ms = Math.round(r.currentRoundTripTime * 1000); this.cabe = r.availableOutgoingBitrate / 1000 || null; }
      else if (r.type === 'inbound-rtp' && r.trackIdentifier === mic) this.vozAgora = { chegou: r.packetsReceived, perdeu: r.packetsLost, som: r.totalSamplesReceived, furo: r.concealedSamples - (r.silentConcealedSamples ?? 0) };
      else if (r.type === 'inbound-rtp' && r.trackIdentifier === tela) vista = { em, l: r.frameWidth, a: r.frameHeight, quadros: r.framesDecoded ?? 0, pulou: r.framesDropped ?? 0, travou: r.freezeCount ?? 0, chegou: r.packetsReceived, perdeu: r.packetsLost, bytes: r.bytesReceived, cod: r.decoderImplementation, codec: s.get(r.codecId)?.mimeType.slice(6) };
    });
    const x = this.vista;
    if (!x) this.travas = 0;
    if (vista && x && vista.quadros >= x.quadros) {
      const seg = (em - x.em) / 1000, veio = vista.chegou - x.chegou, foi = vista.perdeu - x.perdeu, n = vista.quadros - x.quadros, jogou = vista.pulou - x.pulou;
      Object.assign(vista, { fps: n / seg, mbps: (vista.bytes - x.bytes) * 8 / 1e6 / seg, perda: 100 * Math.max(0, foi) / Math.max(1, veio + foi), atraso: 100 * jogou / Math.max(1, n + jogou) });
    }
    this.vista = vista;
    // O pedido de ver, ou de parar de ver, se perde se a sala reinicia bem na hora. Se por duas
    // medidas o que chega não combina com o que foi pedido, pede de novo.
    this.teima = (!!video && !video.muted) === this.assisto ? 0 : (this.teima ?? 0) + 1;
    if (this.teima >= 2) { this.teima = 0; this.sinal({ assistir: this.assisto, abre }); }
  }

  // Uma frase para o registro. Nunca leva endereço.
  contar(m, de) {
    const n = x => (x ?? 0).toFixed(1).replace('.', ',');
    return `${this.nome} ${m.l}x${m.a} a ${Math.round(m.fps)} quadros${de ? ` de ${Math.round(m.captura ?? 0)}` : ''}, ${n(m.mbps)} Mbps, ${m.codec} ${m.cod}${de ? ` ${n(m.ms)} ms por quadro` : ''}, perda ${n(m.perda)}%, rede ${this.ms} ms${de ? `, cabe ${n(this.cabe / 1000)} Mbps, segura: ${this.regua?.motivo || 'nada'}` : `, travou ${m.travou - (this.travas ?? 0)} vezes`}`;
  }

  vozRuim() {
    const v = this.vozAgora, x = this.vozAntes; this.vozAntes = v;
    if (!v || !x || v.chegou < x.chegou) return '';
    const foi = Math.max(0, v.perdeu - x.perdeu), perda = 100 * foi / Math.max(1, v.chegou - x.chegou + foi), furo = 100 * Math.max(0, v.furo - x.furo) / Math.max(1, v.som - x.som);
    return perda > 5 || this.ms > 400 ? `voz com ${this.nome} ruim: perda ${Math.round(perda)}%, buracos ${Math.round(furo)}%, rede ${this.ms} ms` : '';
  }

  // regular olha a tela que esta pessoa recebe e ajusta o tamanho. Roda a cada segundo.
  async regular() {
    const tr = this.saidas.telaV, regua = this.regua;
    if (!regua || !tr?.sender.track || this.pc.connectionState !== 'connected') return;
    const s = await tr.sender.getStats(), m = { em: performance.now() };
    s.forEach(r => {
      if (r.type === 'outbound-rtp') Object.assign(m, { l: r.frameWidth, a: r.frameHeight, quadros: r.framesEncoded, tempo: r.totalEncodeTime, qps: r.qpSum, bytes: r.bytesSent, cod: r.encoderImplementation, placa: r.powerEfficientEncoder, codec: s.get(r.codecId)?.mimeType.slice(6) });
      else if (r.type === 'remote-inbound-rtp') m.perda = (r.fractionLost ?? 0) * 100;
      else if (r.type === 'media-source') Object.assign(m, { captura: r.framesPerSecond, cl: r.width, ca: r.height });
      else if (r.type === 'candidate-pair' && r.nominated && r.availableOutgoingBitrate) { this.cabe = m.cabe = r.availableOutgoingBitrate / 1000; m.rtt = r.currentRoundTripTime * 1000; }
    });
    const x = this.antes; this.antes = m;
    if (!x || !m.quadros || m.quadros < x.quadros || regua !== this.regua) return;
    const n = m.quadros - x.quadros, seg = (m.em - x.em) / 1000;
    Object.assign(m, { fps: n / seg, ms: n ? (m.tempo - x.tempo) * 1000 / n : 0, qp: n && /26[45]/.test(m.codec) ? (m.qps - x.qps) / n : 0, mbps: (m.bytes - x.bytes) * 8 / 1e6 / seg });
    m.media = x.media ? (x.media * 2 + m.fps) / 3 : m.fps; // para mostrar sem ficar pulando
    this.tela = m;
    if (regua.passo?.(m)) this.aplicarAjustes();
    if (regua.passo && m.cabe) this.empurrar(m);
  }

  fechar() { this.pc.onconnectionstatechange = null; this.pc.close(); this.som.srcObject = null; this.voz.pararDeOuvir(this.sid); }
}

export class Voz extends EventTarget {
  canal = null; sid = null; ice = []; pares = new Map();
  locais = { mic: null, camera: null, tela: null };
  mudo = guarda.ler('mudo', false); surdo = false; qualidade = guarda.ler('qualidade', 'jogo');
  previa = null; // a própria tela, menor e com menos quadros, só para quem mostra se ver
  falando = new Set(); semMicrofone = false;
  querVer = new Set(); // de quem quero ver a tela; vale mesmo antes de a ligação existir
  semSom = false; // o microfone está aberto aqui, mas não chega som nenhum (mudo no fone, por exemplo)
  ultimaFala = new Map();
  vez = ''; // muda a cada entrada na voz
  #ouvidos = new Map(); #relogios = []; #apertada = false; #avisado = false; #confirmado = false;
  #presos = []; #lista = []; #mic = null; #ultimoSom = 0; #faleiMudo = 0; #avisouMudo = 0; #relogioTela = null; #voltas = 0; #visto = { ms: -99, calados: '' };

  constructor(rede) { super(); this.rede = rede; }

  // Junta várias mudanças seguidas num redesenho só.
  avisar() {
    if (this.#avisado) return;
    this.#avisado = true;
    queueMicrotask(() => { this.#avisado = false; this.dispatchEvent(new Event('mudou')); });
  }

  // ---- Entrar e sair ----

  async entrar(canal) {
    if (this.canal === canal) return;
    if (this.canal) this.#desligarPares();
    const novo = !this.canal;
    this.canal = canal; this.#confirmado = false; this.vez = sorteio(); this.ultimaFala.clear();
    anota('entrou na voz');
    if (novo) {
      this.ctx ??= new AudioContext();
      this.ctx.resume();
      conhecerPlaca();
      await this.abrirMic();
      if (this.canal !== canal) return;
      this.#relogios = [setInterval(() => this.#medirFala(), 70),
        setInterval(async () => { await Promise.all([...this.pares.values()].map(p => p.medir().then(() => p.destravar()).catch(() => {}))); if (++this.#voltas % 5 === 0) this.#registrar(); this.#medido(); }, 3000)];
    }
    this.#pedirEntrada();
    this.avisar();
  }

  sair(avisar = true) {
    if (!this.canal) return;
    anota(avisar ? 'saiu da voz' : 'a sala tirou da voz');
    this.canal = null; this.semSom = false;
    this.#desligarPares();
    if (avisar) this.rede.mandar('voz', { canal: '' });
    this.#relogios.forEach(clearInterval);
    for (const k of Object.keys(this.locais)) this.#largar(k);
    this.pararDeOuvir('eu');
    this.falando.clear(); this.querVer.clear();
    this.avisar();
  }

  // A ligação com a sala caiu e voltou. A voz e a tela, que vão direto de um PC para o
  // outro, continuam como estavam se a sala devolveu o mesmo número.
  voltar(sid, ice) {
    const mesmo = this.sid === sid;
    this.sid = sid; this.ice = ice.map(({ urls, username, credential }) => ({ urls, username, credential }));
    if (!this.canal) { this.#presos = []; return; }
    this.#confirmado = false;
    if (!mesmo) { this.#desligarPares(); this.#presos = []; this.vez = sorteio(); }
    this.#pedirEntrada(true); // volta: ninguém clicou, então a sala não precisa tirar a voz de outro aparelho
    for (const v of this.#presos.splice(0)) this.rede.mandar('sinal', v);
  }

  mandarSinal(v) { if (!this.rede.mandar('sinal', v) && this.#presos.length < 300) this.#presos.push(v); }

  // O que se mede muda pouco. A página inteira só é refeita quando muda algo que ela mostra:
  // a demora da rede ou o "calado há tantos minutos". O resto escuta só o 'medido'.
  #medido() {
    const ms = Math.max(0, ...this.presentes().map(p => p.ms ?? 0)), calados = [...this.ultimaFala.keys()].map(k => Math.floor(this.calado(k) / 60000)).map(m => m < 3 ? 0 : m < 60 ? m : 60 * Math.floor(m / 60)).join();
    const mudou = calados !== this.#visto.calados || Math.abs(ms - this.#visto.ms) > Math.max(5, this.#visto.ms * 0.2);
    if (mudou) { this.#visto = { ms, calados }; this.avisar(); }
    this.dispatchEvent(new Event('medido'));
  }

  // A cada 15 s, como a tela está indo; e a voz, só quando está ruim.
  #registrar() {
    const vao = [], vem = [];
    for (const p of this.presentes()) {
      if (p.assistido && p.tela?.fps != null) vao.push(p.contar(p.tela, true));
      if (p.vista?.fps != null) { vem.push(p.contar(p.vista)); p.travas = p.vista.travou; }
      const r = p.vozRuim(); if (r) anota(r);
    }
    if (vao.length) anota('mostrando a tela para ' + vao.join('; '));
    if (vem.length) anota('vendo a tela de ' + vem.join('; '));
  }

  // Avisa que está saindo de propósito, para o outro lado não esperar uma volta.
  #desligarPares() { for (const p of this.pares.values()) { p.sinal({ tchau: true }); p.fechar(); } this.pares.clear(); }
  foi(sid) { this.#desligar(sid); this.avisar(); }
  #desligar(sid) { this.pares.get(sid)?.fechar(); this.pares.delete(sid); }

  // presentes são as ligações com quem a sala diz que está no canal agora.
  presentes() { return [...this.pares.values()].filter(p => !p.sumiu); }

  // lista é quem o servidor diz que está em cada canal.
  sincronizar(lista) {
    this.#lista = lista;
    if (!this.canal) return;
    const eu = lista.find(v => v.sid === this.sid);
    if (!eu || eu.canal !== this.canal) {
      if (this.#confirmado) this.sair(false); // o canal foi apagado ou a voz foi para outra aba
      return; // senão, o pedido de entrada ainda está a caminho
    }
    this.#confirmado = true;
    const aqui = lista.filter(v => v.canal === this.canal && v.sid !== this.sid);
    for (const [sid, p] of this.pares) {
      const v = aqui.find(x => x.sid === sid);
      if (v && (v.vez ?? '') === p.vez) { p.sumiu = 0; continue; }
      // Sumiu da lista, mas a voz direta segue viva: a sala pode ter reiniciado e a pessoa
      // está voltando. Se saiu mesmo, o outro lado já desligou.
      if (!v && p.pc.connectionState === 'connected' && Date.now() - (p.sumiu ||= Date.now()) < ESPERE_VOLTA) { setTimeout(() => this.sincronizar(this.#lista), ESPERE_VOLTA + 100); continue; }
      this.#desligar(sid);
    }
    for (const v of aqui) {
      const p = this.pares.get(v.sid) ?? this.#novoPar(v.sid, v.vez ?? '');
      p.pessoa = v.pessoa;
      if (!v.tela) { this.querVer.delete(v.pessoa); p.assisto = false; }
      else if (this.querVer.has(v.pessoa) !== p.assisto) p.assistir(!p.assisto);
      this.#volume(p);
      if (!this.ultimaFala.has(v.sid)) this.ultimaFala.set(v.sid, Date.now());
    }
    for (const sid of this.ultimaFala.keys()) if (sid !== 'eu' && !aqui.some(v => v.sid === sid)) this.ultimaFala.delete(sid);
    this.avisar();
  }

  #novoPar(sid, vez) { const p = new Par(this, sid, vez); this.pares.set(sid, p); return p; }

  // O recado pode chegar antes da lista atualizada.
  sinal({ de, vez = '', d }) {
    if (!this.canal || d.sua && d.sua !== this.vez) return; // era para uma entrada anterior
    if (this.pares.has(de) && this.pares.get(de).vez !== vez) this.#desligar(de); // a pessoa entrou de novo
    (this.pares.get(de) ?? this.#novoPar(de, vez)).receber(d);
  }

  #estado() { return { mudo: this.mudo || this.semMicrofone, surdo: this.surdo, camera: !!this.locais.camera, tela: !!this.locais.tela, semSom: this.semSom && !this.mudo && !this.surdo }; }
  publicarEstado() { if (this.canal) this.rede.mandar('estado', this.#estado()); }
  #pedirEntrada(volta = false) { this.rede.mandar('voz', { canal: this.canal, vez: this.vez, volta, ...this.#estado() }); }

  // ---- Microfone ----

  get filtro() { const a = guarda.ler('audio', {}), f = guarda.ler('filtro', a.ruido === false ? 'nada' : 'forte'); return FILTROS[f] ? f : 'forte'; }

  async abrirMic() {
    const p = guarda.ler('audio', {}), filtro = this.filtro;
    const pedir = id => navigator.mediaDevices.getUserMedia({ audio: {
      deviceId: id ? { exact: id } : undefined, echoCancellation: p.eco ?? true, noiseSuppression: filtro === 'leve', autoGainControl: p.ganho ?? true, channelCount: 1 } });
    let cru = null, limpo = null;
    try { cru = await pedir(p.mic).catch(e => p.mic && e.name !== 'NotAllowedError' ? pedir(null) : Promise.reject(e)); }
    catch (e) { anota(`microfone não abriu: ${e.name}`); this.dispatchEvent(new CustomEvent('erro', { detail: { onde: 'mic', e } })); }
    // cru fica sempre aberto, para notar o mudo do fone; quem é enviado é o limpo.
    if (cru && FILTROS[filtro].arquivo) try { limpo = await filtrar(cru, filtro); } catch (e) {
      anota(`filtro de ruído não abriu: ${e.message}`);
      cru.getAudioTracks()[0].applyConstraints({ noiseSuppression: true }).catch(() => {});
    }
    if (cru) limpo ??= { fluxo: cru.clone(), fechar() {} };
    const parar = () => { cru?.getTracks().forEach(t => t.stop()); limpo?.fluxo.getTracks().forEach(t => t.stop()); limpo?.fechar(); };
    if (!this.canal) { parar(); return; }
    const velho = this.#mic, novo = limpo?.fluxo ?? null;
    this.#mic = cru && { parar };
    this.locais.mic = novo;
    this.semMicrofone = !cru; this.semSom = false; this.#ultimoSom = performance.now();
    velho?.parar();
    this.pararDeOuvir('cru');
    this.#aplicarMudo();
    if (novo) {
      const t = cru.getAudioTracks()[0];
      anota(`microfone aberto, filtro ${FILTROS[filtro].nome}`);
      t.onended = () => { anota('o microfone foi desligado do PC'); if (this.canal && this.locais.mic === novo) this.abrirMic(); };
      t.onmute = () => anota('o Windows ou o fone fechou o microfone'); t.onunmute = () => anota('microfone de volta');
      this.ouvir('eu', novo); this.ouvir('cru', cru);
      this.ultimaFala.set('eu', this.ultimaFala.get('eu') ?? Date.now());
      for (const par of this.pares.values()) if (par.comecou) await par.por('mic', novo.getAudioTracks()[0], novo, { kbps: 64 });
    }
    this.publicarEstado();
    this.avisar();
  }

  #aplicarMudo() {
    const aberto = !this.mudo && !this.surdo && (!guarda.ler('apertar', false) || this.#apertada);
    this.locais.mic?.getAudioTracks().forEach(t => { t.enabled = aberto; });
  }

  apertar(sim) { if (this.#apertada !== sim) { this.#apertada = sim; this.#aplicarMudo(); } }
  reaplicar() { this.#aplicarMudo(); for (const p of this.pares.values()) this.#volume(p); this.avisar(); }

  mudar(mudo) {
    if (this.surdo && !mudo) this.surdo = false; // abrir o microfone também volta a ouvir
    this.mudo = mudo;
    guarda.por('mudo', mudo);
    this.reaplicar(); this.publicarEstado();
  }

  ensurdecer(surdo) { this.surdo = surdo; this.reaplicar(); this.publicarEstado(); }

  #volume(p) {
    p.som.volume = guarda.ler('volume.' + p.pessoa, 1);
    p.som.muted = this.surdo;
    const s = guarda.ler('saida', '');
    if (p.som.setSinkId && p.som.sinkId !== s) p.som.setSinkId(s).catch(() => {});
  }

  // ---- Câmera e tela ----

  async ligarCamera() {
    if (this.locais.camera) return this.#largarE('camera');
    const id = guarda.ler('camera', '');
    try {
      const f = await navigator.mediaDevices.getUserMedia({ video: { deviceId: id ? { ideal: id } : undefined, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } });
      if (!this.canal) { f.getTracks().forEach(t => t.stop()); return; }
      this.locais.camera = f;
      f.getVideoTracks()[0].onended = () => this.#largarE('camera');
      for (const p of this.pares.values()) if (p.comecou) await p.por('camera', f.getVideoTracks()[0], f, { kbps: 1500 });
      this.publicarEstado(); this.avisar();
    } catch (e) { this.dispatchEvent(new CustomEvent('erro', { detail: { onde: 'camera', e } })); }
  }

  async ligarTela(qualidade, comSom) {
    const q = QUALIDADES[qualidade];
    this.qualidade = qualidade; guarda.por('qualidade', qualidade);
    try {
      const f = await navigator.mediaDevices.getDisplayMedia({
        video: { width: { max: q.l }, height: { max: q.a }, frameRate: { ideal: q.fps, max: q.fps } },
        // Sem os filtros de voz, que estragam música e jogo; e sem devolver a voz dos amigos.
        audio: comSom && { echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 2, restrictOwnAudio: true, suppressLocalAudioPlayback: false },
        systemAudio: comSom ? 'include' : 'exclude', windowAudio: comSom ? 'system' : 'exclude', surfaceSwitching: 'include', selfBrowserSurface: 'exclude',
      });
      if (!this.canal) { f.getTracks().forEach(t => t.stop()); return; }
      if (this.locais.tela) await this.#largar('tela');
      this.locais.tela = f;
      // Desenhar a própria tela inteira a 60 quadros gastaria à toa o PC de quem está jogando.
      const leve = f.getVideoTracks()[0].clone();
      this.previa = new MediaStream([leve]);
      leve.applyConstraints({ width: { max: 960 }, height: { max: 540 }, frameRate: { max: 15 } }).catch(() => {});
      this.#relogioTela = setInterval(() => { for (const p of this.pares.values()) p.regular().catch(() => {}); }, 1000);
      const v = f.getVideoTracks()[0];
      v.contentHint = q.dica;
      v.onended = () => { if (this.locais.tela === f) this.pararTela(); };
      if (comSom && !f.getAudioTracks().length) this.dispatchEvent(new Event('telaSemSom'));
      for (const p of this.pares.values()) if (p.assistido) await p.publicarTela();
      this.publicarEstado(); this.avisar();
    } catch (e) { if (e.name !== 'NotAllowedError') this.dispatchEvent(new CustomEvent('erro', { detail: { onde: 'tela', e } })); }
  }

  pararTela() { return this.#largarE('tela'); }
  async #largarE(tipo) { await this.#largar(tipo); this.publicarEstado(); this.avisar(); }

  async #largar(tipo) {
    const f = this.locais[tipo];
    if (!f) return;
    this.locais[tipo] = null;
    if (tipo === 'tela') { clearInterval(this.#relogioTela); this.previa?.getTracks().forEach(t => t.stop()); this.previa = null; }
    if (tipo === 'mic') { this.#mic?.parar(); this.#mic = null; this.pararDeOuvir('cru'); }
    f.getTracks().forEach(t => { t.onended = null; t.stop(); });
    for (const p of this.pares.values()) {
      if (tipo === 'tela') p.assistido = false;
      for (const k of tipo === 'tela' ? CHAVES_TELA : [tipo]) await p.tirar(k);
    }
  }

  assistir(pessoa, ligado) {
    ligado ? this.querVer.add(pessoa) : this.querVer.delete(pessoa);
    for (const p of this.pares.values()) if (p.pessoa === pessoa && p.assisto !== ligado) p.assistir(ligado);
    this.avisar();
  }

  // Cada pessoa que assiste é uma conta a mais. Sem placa de vídeo que faça, começa supondo que
  // cada quatro núcleos dão uma tela 1080p60; depois cada Regulador corrige pelo que medir.
  dividirPC() {
    if (faz.length) return;
    const cada = (navigator.hardwareConcurrency || 4) / 4 * 1920 * 1080 * 60 / Math.max(1, this.plateia());
    for (const p of this.pares.values()) if (p.regua?.dividir?.(cada)) p.aplicarAjustes();
  }

  plateia() { return this.presentes().filter(p => p.assistido).length; }

  // comoVai diz como a própria tela está chegando em quem assiste, contando pelo pior.
  comoVai() {
    const todos = this.presentes().filter(p => p.assistido && p.tela?.fps != null);
    if (!todos.length) return null;
    const conta = p => p.tela.l * p.tela.a * Math.min(p.tela.fps, p.tela.captura || 99), pior = todos.reduce((a, b) => conta(b) < conta(a) * 0.9 ? b : a);
    const presos = todos.filter(p => p.regua?.motivo), so = todos.length > 1 && presos.length === 1 && presos[0].nome;
    return { ...pior.tela, fps: pior.tela.media, motivo: pior.regua?.motivo, so };
  }

  // calado é há quanto tempo, em ms, a pessoa não fala. sid 'eu' é a própria pessoa.
  calado(sid) { return this.ultimaFala.has(sid) ? Date.now() - this.ultimaFala.get(sid) : 0; }

  // ---- Quem está falando ----

  ouvir(quem, fluxo) {
    this.pararDeOuvir(quem);
    if (!this.ctx || !fluxo.getAudioTracks().length) return;
    const origem = this.ctx.createMediaStreamSource(fluxo), an = this.ctx.createAnalyser();
    an.fftSize = 512;
    origem.connect(an);
    this.#ouvidos.set(quem, { origem, an, dados: new Float32Array(an.fftSize), ate: 0 });
  }

  pararDeOuvir(quem) { this.#ouvidos.get(quem)?.origem.disconnect(); this.#ouvidos.delete(quem); this.falando.delete(quem); }

  #medirFala() {
    const agora = performance.now();
    let mudou = false;
    for (const [quem, o] of this.#ouvidos) {
      o.an.getFloatTimeDomainData(o.dados);
      let soma = 0;
      for (const v of o.dados) soma += v * v;
      const nivel = Math.sqrt(soma / o.dados.length);
      if (quem === 'cru') { this.#vigiar(nivel, agora); continue; }
      if (nivel > 0.012) o.ate = agora + 300;
      const fala = o.ate > agora;
      if (fala) this.ultimaFala.set(quem, Date.now());
      if (fala !== this.falando.has(quem)) { mudou = true; fala ? this.falando.add(quem) : this.falando.delete(quem); }
    }
    if (mudou) this.dispatchEvent(new Event('fala'));
  }

  // O microfone de verdade nunca é um zero perfeito. Zero por muito tempo é o mudo do fone,
  // o do Windows ou o microfone errado.
  #vigiar(nivel, agora) {
    const fechado = this.mudo || this.surdo || guarda.ler('apertar', false);
    if (nivel > 0.0001 || fechado) this.#ultimoSom = agora;
    // O filtro do navegador também zera o silêncio; com ele, espera bem mais.
    const sem = agora - this.#ultimoSom > (this.filtro === 'leve' ? 180000 : 15000);
    if (sem !== this.semSom) {
      this.semSom = sem;
      anota(sem ? 'o microfone está aberto, mas não capta nada' : 'o microfone voltou a captar');
      this.publicarEstado(); this.avisar();
      if (sem) this.dispatchEvent(new Event('semSom'));
    }
    if (!this.mudo || nivel < 0.04) { this.#faleiMudo = Math.max(0, this.#faleiMudo - 1); return; }
    if (++this.#faleiMudo > 12 && agora - this.#avisouMudo > 60000) { this.#avisouMudo = agora; this.#faleiMudo = 0; this.dispatchEvent(new Event('faleiMudo')); }
  }
}
