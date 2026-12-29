// Conversa com o servidor da sala, com reconexão automática.
import { anota } from './diario.js';

const VIVO = 15000;

export class Rede extends EventTarget {
  #ws = null; #tentativa = 0; #parou = true; #relogio = null; #vivo = null; #prazo = null; #calados = 0; #pingou = 0; #desde = 0; #caiu = 0;
  sid = null; // o número desta conexão; a sala o devolve depois de uma queda

  constructor(credenciais) {
    super();
    this.credenciais = credenciais;
    addEventListener('online', () => { if (this.#parou) return; if (this.ligada) this.#conferir(); else this.ligar(); });
  }

  ligar() {
    this.#parou = false;
    clearTimeout(this.#relogio); clearTimeout(this.#prazo);
    const velho = this.#ws, ws = this.#ws = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
    velho?.close();
    // Sem internet, a tentativa pode ficar pendurada por minutos.
    this.#prazo = setTimeout(() => this.#perder(ws, 'a sala não atendeu'), 12000);
    ws.onopen = () => ws.send(JSON.stringify({ t: 'entrar', sid: this.sid ?? undefined, ...this.credenciais() }));
    ws.onmessage = e => {
      if (ws !== this.#ws) return;
      this.#calados = 0;
      if (this.#pingou && e.data === 'pong') { const ms = Date.now() - this.#pingou; if (ms > 2500) anota(`a sala demorou ${(ms / 1000).toFixed(1)} s para responder`); }
      if (e.data === 'pong') { this.#pingou = 0; return; }
      const m = JSON.parse(e.data);
      if (m.t === 'ola') {
        clearTimeout(this.#prazo);
        this.#tentativa = 0; this.ligada = true; this.sid = m.sid; this.#desde = Date.now();
        anota(this.#caiu ? `voltou para a sala depois de ${((Date.now() - this.#caiu) / 1000).toFixed(1)} s` : 'entrou na sala');
        this.#caiu = 0;
        clearInterval(this.#vivo);
        this.#vivo = setInterval(() => this.#pulsar(), VIVO);
      }
      if (m.t === 'recusado' || m.t === 'removido') { anota(`a sala recusou: ${m.motivo ?? 'removido'}`); this.sid = null; this.parar(); }
      this.dispatchEvent(new CustomEvent(m.t, { detail: m }));
    };
    ws.onclose = e => this.#perder(ws, `código ${e.code}${e.reason ? ' ' + e.reason : ''}`);
  }

  // Duas batidas sem resposta: a ligação morreu e ninguém avisou.
  #pulsar() {
    if (this.#calados >= 2) { this.#perder(this.#ws, 'a sala parou de responder'); return; }
    this.#calados++; this.#pingou ||= Date.now();
    try { this.#ws.send('ping'); } catch { /* o fechamento cuida */ }
  }

  #conferir() { const ws = this.#ws; this.#calados = 1; this.#pulsar(); setTimeout(() => { if (ws === this.#ws && this.#calados) this.#perder(ws, 'a rede mudou'); }, 5000); }

  #perder(ws, motivo) {
    if (ws !== this.#ws || this.#parou) return;
    clearInterval(this.#vivo); clearTimeout(this.#prazo); clearTimeout(this.#relogio);
    this.#ws = null; this.#calados = 0; this.#pingou = 0;
    try { ws.close(); } catch { /* idem */ }
    if (this.ligada) anota(`caiu da sala (${motivo}) depois de ${Math.round((Date.now() - this.#desde) / 1000)} s; internet do PC: ${navigator.onLine ? 'sim' : 'não'}`);
    else if (this.#tentativa < 3 || this.#tentativa % 20 === 0) anota(`não conseguiu voltar (${motivo})`);
    this.#caiu ||= this.sid ? Date.now() : 0;
    this.ligada = false;
    this.dispatchEvent(new CustomEvent('caiu'));
    const espera = Math.min(10000, 250 * 2 ** this.#tentativa++) * (0.7 + Math.random() * 0.6);
    this.#relogio = setTimeout(() => this.ligar(), espera);
  }

  parar() { this.#parou = true; this.ligada = false; clearTimeout(this.#relogio); clearTimeout(this.#prazo); clearInterval(this.#vivo); const ws = this.#ws; this.#ws = null; ws?.close(); }

  mandar(t, dados = {}) {
    if (!this.ligada || this.#ws?.readyState !== WebSocket.OPEN) return false;
    this.#ws.send(JSON.stringify({ t, ...dados }));
    return true;
  }

  ao(t, f) { this.addEventListener(t, e => f(e.detail)); return this; }
}
