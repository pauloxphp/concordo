// Seis pessoas na voz e três vendo a mesma tela.
const { teste, ok, ate, pessoa, voz, todosLigados, mostrarTela, quadros, FOTOS } = require('./comum.js');
teste(async ({ b, servidor }) => {
  const s = await servidor(), ps = [await pessoa(b, s.dono, 'Paulo')];
  for (const n of ['Bia', 'Caio Souza', 'Duda', 'Edu', 'Fê']) ps.push(await pessoa(b, s.link, n));
  for (const p of ps) await voz(p);
  ok('seis pessoas, todas ligadas entre si', await todosLigados(ps, 30000));
  await mostrarTela(ps[0], 'leve');
  for (const p of ps.slice(1, 4)) await p.click('text=Assistir');
  ok('três assistindo ao mesmo tempo', await ate(async () => { for (const p of ps.slice(1, 4)) if (!await quadros(p)) return false; return true; }, 25000));
  const cabe = p => p.evaluate(() => { const g = document.querySelector('.palco').getBoundingClientRect(); return [...document.querySelectorAll('.quadro')].every(q => { const r = q.getBoundingClientRect(); return r.width > 40 && r.height > 40 && r.left >= g.left - 1 && r.right <= g.right + 1 && r.bottom <= g.bottom + 1; }); });
  ok('miniaturas todas dentro da tela', await cabe(ps[1])); await ps[1].screenshot({ path: FOTOS + '/seis.png' });
  for (const [i, n] of [[2, 'também no celular'], [4, 'sem ninguém em destaque, no celular']]) {
    await ps[i].setViewportSize({ width: 390, height: 780 }); await ps[i].waitForTimeout(300);
    ok(n, await cabe(ps[i])); await ps[i].screenshot({ path: `${FOTOS}/seis-cel-${i}.png` });
  }
});
