// O que acontece com os outros quando alguém está fora da sala: liga a tela, fecha a janela, perde a internet de vez.
// VER=1 também mede a internet que morre sem avisar (3 minutos).
const { teste, ok, ate, dorme, pessoa, voz, todosLigados, mostrarTela, quadros, lista, meio, QUEDA } = require('./comum.js');
teste(async ({ b, servidor }) => {
  const s = await servidor(), m = await meio(s.porta), a = await pessoa(b, s.dono, 'Paulo'), c = await pessoa(b, `${m.base}/#convite=${s.convite}`, 'Bia');
  c.tolera = QUEDA;
  for (const p of [a, c]) await voz(p);
  await todosLigados([a, c]);
  const anda = async () => { const q = await quadros(c); await dorme(400); return q && await quadros(c) > q; };
  async function foraEnquanto(f) { m.cortar(); const caiu = await ate(() => c.evaluate(() => !concordo.rede.ligada)); await f(); const fora = await c.evaluate(() => !concordo.rede.ligada); m.religar(); return await ate(() => c.evaluate(() => concordo.rede.ligada), 15000) && caiu && fora; }

  ok('Bia ficou fora da sala enquanto a tela foi ligada', await foraEnquanto(async () => { await mostrarTela(a); await dorme(2000); }));
  await c.click('text=Assistir').catch(() => {});
  ok('e ao voltar passa a ver a tela', await ate(anda, 12000));
  ok('Bia ficou fora enquanto a tela parou e voltou', await foraEnquanto(async () => { await a.click('[aria-label="Parar de mostrar a tela"]'); await dorme(500); await mostrarTela(a); await dorme(1500); }));
  await dorme(1500); await c.click('text=Assistir', { timeout: 1500 }).catch(() => {});
  ok('e ao voltar vê a tela nova', await ate(anda, 10000), await c.evaluate(() => document.querySelector('.quadro.tela .centro')?.textContent ?? 'sem quadro'));

  const some = async (nome, ms) => { const t = Date.now(); return await ate(async () => !(await lista(a)).includes(nome), ms) ? (Date.now() - t) / 1000 : 0; };
  const d = await pessoa(b, s.link, 'Duda'); await voz(d); await ate(async () => (await lista(a)).includes('Duda'));
  await d.close(); let t = await some('Duda', 5000);
  ok('quem fecha a janela some da lista na hora', t && t < 2, `${t.toFixed(1)} s`);

  m.cortar(); t = await some('Bia', 45000);
  ok('quem perde a internet some da lista em até 40 s, mas não antes de 20', t > 20 && t < 40, `${t.toFixed(1)} s`);
  ok('e a sala continua para os outros', await a.evaluate(() => !!concordo.voz.canal && concordo.rede.ligada));
  m.religar(); ok('se a internet volta, a pessoa volta para a voz sozinha', await ate(async () => (await lista(a)).includes('Bia'), 20000));
  if (process.env.VER) { m.congelar(true); t = await some('Bia', 200000); console.log(`      internet que morre sem avisar: some da lista em ${t ? t.toFixed(0) + ' s' : 'mais de 200 s'}`); }
  m.fechar();
}, { limite: process.env.VER ? 360 : 150 });
