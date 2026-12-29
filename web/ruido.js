// Filtros de barulho para o microfone. Rodam neste PC, antes de a voz sair.
// Medidos com voz humana e barulho por cima: o forte (RNNoise) tira ventilador e rua
// quase sem mexer na voz; o máximo (GTCRN) corta até teclado, mas abafa um pouco.
export const FILTROS = {
  forte: { nome: 'Forte', detalhe: 'Tira ventilador, ar-condicionado e barulho de rua. Recomendado.', arquivo: 'rnnoise' },
  maximo: { nome: 'Máximo', detalhe: 'Corta até teclado mecânico. A voz pode ficar um pouco abafada.', arquivo: 'gtcrn' },
  leve: { nome: 'Leve', detalhe: 'O filtro do próprio navegador. Para PC fraco.' },
  nada: { nome: 'Desligado', detalhe: 'Manda o som do microfone como ele é.' },
};

let ctx; const prontos = {};

async function preparar(arquivo) {
  // Os filtros só trabalham em 48 kHz.
  ctx ??= new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
  if (ctx.state !== 'running') await ctx.resume();
  prontos[arquivo] ??= Promise.all([
    fetch(`ruido/${arquivo}.wasm`).then(r => r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))),
    ctx.audioWorklet.addModule(`ruido/${arquivo}.js`),
  ]).catch(e => { delete prontos[arquivo]; throw e; });
  return (await prontos[arquivo])[0];
}

export async function filtrar(cru, qual) {
  const { arquivo } = FILTROS[qual], wasmBinary = await preparar(arquivo);
  const origem = ctx.createMediaStreamSource(cru), destino = ctx.createMediaStreamDestination();
  destino.channelCount = 1;
  const filtro = new AudioWorkletNode(ctx, '@sapphi-red/web-noise-suppressor/' + arquivo, { processorOptions: { maxChannels: 1, wasmBinary } });
  origem.connect(filtro).connect(destino);
  return { fluxo: destino.stream, fechar() { origem.disconnect(); filtro.port.postMessage('destroy'); filtro.disconnect(); } };
}
