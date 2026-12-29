// No celular e no tema claro: a tela de alguém chega e nada fica maior que a tela do aparelho.
const { teste, ok, ate, pessoa, voz, mostrarTela, quadros, FOTOS } = require('./comum.js');
teste(async ({ b, servidor }) => {
  const s = await servidor(), a = await pessoa(b, s.dono, 'Paulo');
  for (const t of ['Fala, pessoal! Hoje tem?', 'Bora, umas 21h', 'Levo o **controle** extra']) { await a.fill('.escrever textarea', t); await a.press('.escrever textarea', 'Enter'); }
  await voz(a); await mostrarTela(a);
  const cel = await pessoa(b, s.link, 'Duda', { viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true, colorScheme: 'light' });
  const cabe = () => cel.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  ok('conversa cabe no celular', await cabe()); await cel.screenshot({ path: FOTOS + '/cel-conversa.png' });
  await cel.click('[aria-label="Abrir canais"]'); await cel.waitForTimeout(250);
  ok('menu de canais cabe', await cabe()); await cel.screenshot({ path: FOTOS + '/cel-menu.png' });
  await voz(cel); await cel.click('text=Assistir');
  ok('celular recebe a tela', await ate(async () => await quadros(cel) > 10, 12000));
  ok('voz cabe no celular', await cabe()); await cel.screenshot({ path: FOTOS + '/cel-voz.png' });
  const claro = await pessoa(b, s.link, 'Edu', { colorScheme: 'light' });
  await voz(claro); await claro.click('text=Assistir');
  ok('duas pessoas assistem', await ate(async () => await quadros(claro) > 10, 12000)); await claro.screenshot({ path: FOTOS + '/claro-voz.png' });
});
