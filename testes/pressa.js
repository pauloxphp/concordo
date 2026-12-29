// Quem clica em Assistir antes de a ligação ficar pronta, e a tela que volta sozinha quando a sala reinicia.
const { teste, ok, ate, pessoa, voz, mostrarTela, quadros, QUEDA } = require('./comum.js');
teste(async ({ b, servidor }) => {
  const s = await servidor(), a = await pessoa(b, s.dono, 'Paulo');
  await voz(a); await mostrarTela(a); await ate(() => a.evaluate(() => !!concordo.voz.locais.tela));
  const dentro = p => p.evaluate(() => JSON.stringify([...concordo.voz.pares.values()].map(x => ({ inicia: x.inicia, sig: x.pc.signalingState, con: x.pc.connectionState, assisto: x.assisto, assistido: x.assistido, tr: x.pc.getTransceivers().map(t => t.direction + '/' + t.currentDirection).join(' ') }))));
  for (let i = 0; i < 2; i++) {
    const c = await pessoa(b, s.link, 'P' + i);
    await c.evaluate(() => { const o = new MutationObserver(() => { const x = [...document.querySelectorAll('button')].find(z => z.textContent === 'Assistir'); if (x) { o.disconnect(); x.click(); } }); o.observe(document.body, { childList: true, subtree: true }); });
    await voz(c);
    const v = await ate(async () => await quadros(c) > 2, 6000);
    ok('assistir com pressa ' + i, v, v ? '' : await dentro(c) + ' ' + await dentro(a));
    await c.context().close(); await ate(() => a.evaluate(() => concordo.voz.pares.size === 0));
  }
  const c = await pessoa(b, s.link, 'Final'); await voz(c); await c.click('text=Assistir');
  // anda: há quadros novos chegando agora, não só uma imagem parada.
  const anda = async () => { const q = await quadros(c); await c.waitForTimeout(400); return q > 0 && await quadros(c) > q; };
  ok('assistindo antes da queda', await ate(anda));
  a.tolera = c.tolera = QUEDA;
  await s.parar(); await s.ligar();
  ok('volta para a sala', await ate(() => c.evaluate(() => concordo.rede.ligada), 20000));
  ok('tela continua depois da queda', await ate(anda, 15000));
  await c.click('.quadro.tela', { position: { x: 200, y: 100 } }); await c.hover('.quadro.tela'); await c.click('[aria-label="Parar de assistir"]');
  ok('parar de assistir avisa quem mostra', await ate(() => a.evaluate(() => concordo.voz.plateia() === 0)));
  await c.click('text=Assistir');
  ok('e dá para assistir de novo', await ate(anda));
}, { limite: 120 });
