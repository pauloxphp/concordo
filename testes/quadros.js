// Quadros por segundo da tela, de ponta a ponta. Q=jogo,leve,texto escolhe as opções. O número bom depende do PC:
// sem placa de vídeo quem comprime é o processador. O teste só cobra que a tela peça 60 quadros e não fique parada.
const { teste, ok, ate, dorme, pessoa, voz, todosLigados, mostrarTela, quadros } = require('./comum.js');
teste(async ({ b, servidor }) => {
  const s = await servidor(), a = await pessoa(b, s.dono, 'Paulo'), c = await pessoa(b, s.link, 'Bia');
  for (const p of [a, c]) await voz(p); await todosLigados([a, c]);
  const pede = { jogo: 60, leve: 30, texto: 15 };
  for (const q of (process.env.Q || 'jogo,leve').split(',')) {
    await mostrarTela(a, q); await c.click('text=Assistir'); await ate(() => quadros(c), 12000); await dorme(5000);
    const antes = await quadros(c), t = Date.now(); await dorme(4000); const chega = (await quadros(c) - antes) / ((Date.now() - t) / 1000);
    const r = await a.evaluate(async () => {
      const [par] = concordo.voz.pares.values(), o = {}, cap = concordo.voz.locais.tela.getVideoTracks()[0].getSettings();
      (await par.pc.getStats()).forEach(x => {
        if (x.type === 'outbound-rtp' && x.kind === 'video') Object.assign(o, { sai: Math.round(x.framesPerSecond), tamanho: `${x.frameWidth}x${x.frameHeight}`, segura: x.qualityLimitationReason, codificador: x.encoderImplementation, msPorQuadro: +(1000 * x.totalEncodeTime / x.framesEncoded).toFixed(1) });
        if (x.type === 'codec' && /video/.test(x.mimeType)) o.codec = x.mimeType;
      });
      return { captura: Math.round(cap.frameRate), ...o };
    });
    ok(`${q}: captura a ${pede[q]} quadros e a tela anda`, r.captura === pede[q] && chega > 5, `chegam ${chega.toFixed(0)}/s ${JSON.stringify(r)}`);
    await a.click('[aria-label="Parar de mostrar a tela"]'); await ate(() => c.evaluate(() => !document.querySelector('.quadro.tela')));
  }
}, { limite: 90, tela: 'display-media-type=monitor,fps=60' });
