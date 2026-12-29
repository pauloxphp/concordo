// A mesma pessoa em dois lugares: a voz fica no último em que ela entrou, mesmo se o outro cair e voltar.
const { teste, ok, ate, dorme, pessoa, dentro, vigiar, voz, meio, QUEDA } = require('./comum.js');
teste(async ({ b, servidor }) => {
  const s = await servidor(), m = await meio(s.porta), pc = await pessoa(b, `${m.base}/#chave=${s.chave}`, 'Paulo'), c = await pessoa(b, s.link, 'Bia');
  for (const p of [pc, c]) await voz(p);
  const naVoz = p => p.evaluate(() => !!concordo.voz.canal), quantos = () => c.evaluate(() => concordo.E.voz_.length);
  await ate(async () => await quantos() === 2);
  const aba = vigiar(await pc.context().newPage(), 'segunda aba'); await aba.goto(m.base); await dentro(aba); await voz(aba);
  ok('segunda aba assume a voz', await ate(async () => !await naVoz(pc) && await naVoz(aba)));
  ok('a pessoa aparece uma vez só', await quantos() === 2);
  await aba.close(); await ate(async () => await quantos() === 1);

  await voz(pc); await ate(async () => await quantos() === 2);
  pc.tolera = QUEDA; m.cortar(); await ate(() => pc.evaluate(() => !concordo.rede.ligada));
  const cel = await pessoa(b, s.dono); await dentro(cel); await voz(cel); // sem internet no PC, continua pelo celular
  ok('celular assume a voz com o PC fora da sala', await ate(async () => await naVoz(cel) && await quantos() === 2));
  m.religar(); await ate(() => pc.evaluate(() => concordo.rede.ligada), 15000); await dorme(1500);
  ok('PC que volta não toma a voz do celular', await naVoz(cel) && !await naVoz(pc), `PC na voz: ${await naVoz(pc)}, celular na voz: ${await naVoz(cel)}`);
  m.fechar();
}, { limite: 90 });
