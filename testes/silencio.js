// Duas pessoas na voz, mudas e sem escrever nada: ninguém pode cair. SILENCIO diz por quantos minutos (padrão 1).
const { teste, ok, dorme, pessoa, voz, todosLigados } = require('./comum.js');
const minutos = Number(process.env.SILENCIO || 1), PASSO = Math.min(30000, minutos * 60000 / 8);
teste(async ({ b, servidor }) => {
  const s = await servidor(), a = await pessoa(b, s.dono, 'Paulo'), c = await pessoa(b, s.link, 'Bia'), ps = [a, c];
  for (const p of ps) { await voz(p); await p.click('[aria-label^="Fechar microfone"]'); }
  ok('os dois ligados', await todosLigados(ps));
  for (const p of ps) {
    await p.evaluate(() => {
      const v = concordo.voz, [par] = v.pares.values();
      window.vigia = { pc: par.pc, sid: concordo.E.sid, quedas: 0, soltou: 0, saiuDaVoz: 0, sozinho: 0 };
      concordo.rede.addEventListener('caiu', () => vigia.quedas++);
      concordo.rede.addEventListener('sala', () => { if (concordo.E.voz_.length !== 2) vigia.sozinho++; });
      par.pc.addEventListener('connectionstatechange', () => { if (par.pc.connectionState !== 'connected') vigia.soltou++; });
      v.addEventListener('mudou', () => { if (!v.canal) vigia.saiuDaVoz++; });
    });
    p.cdp = await p.context().newCDPSession(p); await p.cdp.send('Performance.enable'); await p.cdp.send('HeapProfiler.enable'); p.medidas = [];
  }
  const pacotes = p => p.evaluate(async () => { let n = 0; (await vigia.pc.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'audio') n = r.packetsReceived; }); return n; });
  let parou = 0; const antes = new Map(), fim = Date.now() + minutos * 60000;
  while (Date.now() < fim) {
    await dorme(PASSO);
    for (const p of ps) {
      const n = await pacotes(p); if (n <= (antes.get(p) ?? 0)) parou++; antes.set(p, n);
      await p.cdp.send('HeapProfiler.collectGarbage');
      const m = Object.fromEntries((await p.cdp.send('Performance.getMetrics')).metrics.map(x => [x.name, x.value]));
      p.medidas.push({ mb: m.JSHeapUsedSize / 1048576, nos: m.Nodes, ouvintes: m.JSEventListeners });
      if (process.env.VER) console.log(new Date().toISOString().slice(11, 19), p.nome, JSON.stringify(p.medidas.at(-1)), JSON.stringify(await p.evaluate(() => ({ ...vigia, pc: 0 }))));
    }
  }
  const media = (l, k) => l.reduce((t, x) => t + x[k], 0) / l.length;
  for (const p of ps) {
    const v = await p.evaluate(() => { const [par] = concordo.voz.pares.values(); const { pc, sid, ...conta } = vigia; return { ...conta, mesma: par?.pc === pc, estado: pc.connectionState, mesmoLugar: concordo.E.sid === sid, na: concordo.voz.canal && concordo.E.voz_.length === 2 }; });
    ok(`${p.nome}: ${minutos} min em silêncio sem cair da sala nem da voz`, !v.quedas && !v.saiuDaVoz && !v.sozinho && v.na && v.mesmoLugar, JSON.stringify(v));
    ok(`${p.nome}: ligação direta é a mesma do começo`, v.mesma && v.estado === 'connected' && !v.soltou);
    // Compara o segundo quarto do tempo com o último: o começo ainda está carregando coisas.
    const n = p.medidas.length, q = Math.max(1, Math.floor(n / 4)), x = p.medidas.slice(q, 2 * q), y = p.medidas.slice(-q);
    const mb = media(y, 'mb') - media(x, 'mb'), nos = media(y, 'nos') - media(x, 'nos'), ouvintes = media(y, 'ouvintes') - media(x, 'ouvintes');
    ok(`${p.nome}: memória não cresce sem parar`, mb < 1.5 && nos < 300 && ouvintes < 100, `de ${media(x, 'mb').toFixed(2)} para ${media(y, 'mb').toFixed(2)} MB, elementos ${nos >= 0 ? '+' : ''}${nos.toFixed(0)}, ouvintes ${ouvintes >= 0 ? '+' : ''}${ouvintes.toFixed(0)}`);
  }
  ok('o som continuou passando o tempo todo', !parou);
}, { limite: minutos * 60 + 120 });
