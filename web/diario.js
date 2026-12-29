// Registro do que acontece com a ligação, para descobrir por que algo caiu ou travou.
// Fica só neste PC até a pessoa clicar em Salvar registro. Nunca leva mensagem, senha,
// convite nem endereço de internet de ninguém.
import { guarda } from './base.js';

const LIMITE = 2500;
let linhas = guarda.ler('diario', []), relogio = null;

export function anota(texto) {
  linhas.push([Date.now(), texto]);
  if (linhas.length > LIMITE) linhas = linhas.slice(-LIMITE * 0.8);
  relogio ??= setTimeout(salvar, 2000);
}
function salvar() { clearTimeout(relogio); relogio = null; guarda.por('diario', linhas); }
addEventListener('pagehide', salvar);

const dois = (n, c = 2) => String(n).padStart(c, '0');
const hora = t => { const d = new Date(t); return `${d.getFullYear()}-${dois(d.getMonth() + 1)}-${dois(d.getDate())} ${dois(d.getHours())}:${dois(d.getMinutes())}:${dois(d.getSeconds())}.${dois(d.getMilliseconds(), 3)}`; };

// Junta com o registro da sala, que só o dono recebe.
export function baixar(daSala = []) {
  const tudo = [...linhas.map(([t, x]) => [t, 'aqui  ', x]), ...daSala.map(l => [l.em, 'sala  ', l.texto])].sort((a, b) => a[0] - b[0]);
  const texto = ['Registro do Concordo, salvo em ' + hora(Date.now()), navigator.userAgent, `${navigator.hardwareConcurrency} núcleos, ${navigator.deviceMemory ?? '?'} GB de memória ou mais, tela ${screen.width}x${screen.height}`, '', ...tudo.map(([t, de, x]) => `${hora(t)}  ${de}${x}`)].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([texto], { type: 'text/plain' }));
  a.download = `concordo-registro-${hora(Date.now()).slice(0, 16).replace(/[ :]/g, '-')}.txt`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}

// ---- O que derruba uma ligação sem ser culpa da sala ----

anota(`abriu (${navigator.onLine ? 'com' : 'sem'} internet)`);
addEventListener('online', () => anota('a internet do PC voltou'));
addEventListener('offline', () => anota('o PC ficou sem internet'));
document.addEventListener('visibilitychange', () => anota(document.hidden ? 'janela escondida' : 'janela à vista'));
addEventListener('error', e => anota(`erro na página: ${e.message} (${String(e.filename).split('/').pop()}:${e.lineno})`));
addEventListener('unhandledrejection', e => anota(`erro na página: ${String(e.reason?.message ?? e.reason).slice(0, 200)}`));
navigator.connection?.addEventListener('change', () => anota(`a rede do PC mudou (${navigator.connection.effectiveType}, ${navigator.connection.type ?? '?'})`));
let ultimo = Date.now();
setInterval(() => { const g = Date.now() - ultimo - 5000; ultimo = Date.now(); if (g > (document.hidden ? 70000 : 8000)) anota(`o PC ou a janela ficou parado por ${Math.round(g / 1000)} s (PC suspenso?)`); }, 5000);
