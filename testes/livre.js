// Entrada livre, convidado sem nome e exigir convite.
const { teste, ok, ate, aparece, pessoa, preencher, voz, todosLigados, NUVEM } = require('./comum.js');
teste(async ({ b, servidor }) => {
  const s = await servidor(), a = await pessoa(b, s.dono, 'Paulo');
  const abrirEntrada = async () => { await a.click('.grupo'); await a.click('text=Deixar entrar sem convite'); await a.click('.janela .perigo'); await ate(() => a.evaluate(() => concordo.E.livre)); };
  if (NUVEM) await abrirEntrada(); // na nuvem o endereço é fixo, então a sala nasce fechada
  const c = await pessoa(b, s.base); await c.waitForSelector('#nome');
  ok('não pede convite', !await c.$('#convite'));
  await c.click('text=Entrar como convidado'); ok('entra com um clique', await aparece(c, '.sala'));
  ok('aparece como Convidado 1', await ate(async () => /Convidado 1/.test(await a.textContent('.lateral'))));
  for (const p of [a, c]) await voz(p);
  ok('já fala na voz', await todosLigados([a, c]));
  await c.reload(); ok('recarregar volta sozinho', await aparece(c, '.sala'));
  const copia = async p => { await p.evaluate(() => { concordo.E.endereco = 'https://x-y-z.trycloudflare.com'; }); await p.click('text=Convidar'); return p.evaluate(() => navigator.clipboard.readText()); };
  ok('link copiado é só o endereço', await copia(a) === 'https://x-y-z.trycloudflare.com');
  await a.click('.grupo'); await a.click('text=Exigir convite para entrar');
  ok('dono fecha a entrada', await ate(() => c.evaluate(() => concordo.E.livre === false)));
  const l = await copia(a); ok('link passa a levar o convite', /#convite=\w{16}$/.test(l), l.replace(/\w{16}$/, '...'));
  const d = await pessoa(b, s.base); await d.click('text=Criar conta');
  ok('sem convite, pede convite', await aparece(d, '#convite'));
  const e = await pessoa(b, s.base + '/' + l.slice(l.indexOf('#')), 'Edu');
  ok('convite fica na barra de endereço', /#convite=/.test(e.url()));
  ok('chave do dono não fica', !/chave/.test(a.url()));
  await abrirEntrada(); await ate(() => e.evaluate(() => concordo.E.livre));
  await d.reload(); await preencher(d, 'Duda');
  ok('dono abre de novo e entra direto', await aparece(d, '.sala'));
});
