// A ligação com a sala corta, congela e a sala reinicia: a voz e a tela, que vão direto de um PC para o outro, não podem parar.
// GELO: por quantos segundos a internet fica travada (padrão 60; com menos de 50 a página nem percebe, e o teste não prova nada).
const { teste, ok, ate, dorme, pessoa, voz, todosLigados, mostrarTela, quadros, meio, QUEDA } = require('./comum.js');
const GELO = Number(process.env.GELO || 60);

const olhar = p => p.evaluate(async () => {
  const [par] = concordo.voz.pares.values(); let som = 0;
  if (par) (await par.pc.getStats()).forEach(r => { if (r.type === 'inbound-rtp' && r.kind === 'audio') som = r.packetsReceived; });
  return { som, mesma: !!par && par.pc === (window.pcDoComeco ??= par.pc) };
});
// semParar mede o maior buraco no som enquanto a condição acontece.
async function semParar(p, nome, enquanto) {
  let som = (await olhar(p)).som, t = Date.now(), pior = 0, mesma = true;
  for (let v = true; v;) { await dorme(100); v = await enquanto(); const e = await olhar(p); mesma &&= e.mesma; if (e.som !== som) { som = e.som; t = Date.now(); } pior = Math.max(pior, Date.now() - t); }
  ok(`${nome}: a voz de ${p.nome} não para`, mesma && pior < 1500, mesma ? `maior buraco ${pior} ms` : 'a ligação foi refeita');
}

teste(async ({ b, servidor }) => {
  const s = await servidor(), m = await meio(s.porta), a = await pessoa(b, s.dono, 'Paulo'), c = await pessoa(b, `${m.base}/#convite=${s.convite}`, 'Bia');
  for (const p of [a, c]) { p.tolera = QUEDA; await voz(p); await p.evaluate(() => { window.quedas = window.voltas = window.sumiu = 0; const r = concordo.rede; r.addEventListener('caiu', () => { if (!window.fora) window.quedas++; window.fora = true; }); r.addEventListener('ola', () => { window.fora = false; window.voltas++; }); r.addEventListener('sala', () => { if (concordo.E.voz_.length < 2) window.sumiu++; }); }); }
  ok('os dois ligados', await todosLigados([a, c]));
  await mostrarTela(a); await c.click('text=Assistir'); ok('tela no começo', await ate(() => quadros(c), 12000));
  const conta = p => p.evaluate(() => ({ quedas, voltas, sumiu, ligada: !!concordo.rede.ligada }));
  // durante roda os dois medidores até a pessoa voltar para a sala e mais 4 segundos.
  async function durante(nome, quem, comeca, termina, prazo) {
    const antes = await conta(quem), viram = (await conta(a)).sumiu; let segue = true;
    const medidas = [a, c].map(p => semParar(p, nome, () => segue));
    await comeca(); await termina();
    const voltou = await ate(async () => { const x = await conta(quem); return x.ligada && x.voltas > antes.voltas; }, prazo);
    await dorme(4000); segue = false; await Promise.all(medidas);
    const depois = await conta(quem);
    ok(`${nome}: a ligação com a sala caiu mesmo, e voltou`, depois.quedas > antes.quedas && voltou, `${depois.quedas - antes.quedas} queda, ${depois.voltas - antes.voltas} volta`);
    return (await conta(a)).sumiu - viram;
  }
  const n1 = await durante('corte de 5 s', c, () => m.cortar(), async () => { await dorme(5000); m.religar(); }, 15000);
  ok('corte de 5 s: para o outro, ninguém saiu da lista', !n1);
  const n2 = await durante(`internet travada ${GELO} s`, c, () => m.congelar(true), async () => { await dorme(GELO * 1000); m.congelar(false); }, 25000);
  ok(`internet travada ${GELO} s: para o outro, ninguém saiu da lista`, !n2);
  await durante('sala reiniciada', a, () => s.parar(), () => s.ligar(), 20000);
  ok('sala reiniciada: os dois de volta na lista', await ate(() => a.evaluate(() => concordo.E.voz_.length === 2)));
  const q = await quadros(c); await dorme(1500);
  ok('a tela continuou o tempo todo', q && await quadros(c) > q && await c.evaluate(() => !!concordo.voz.presentes()[0]?.assisto));
  m.fechar();
}, { limite: GELO + 150 });
