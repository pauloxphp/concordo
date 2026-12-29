// "calado há X min" para achar quem esqueceu o microfone fechado, e o aviso de microfone sem som (mudo no botão do fone).
const { teste, ok, ate, aparece, dorme, pessoa, voz, todosLigados } = require('./comum.js');
// Um microfone de mentira com botão de mudo no fone: window.fone(false) para de mandar som, sem o navegador saber.
const FONE = `navigator.mediaDevices.getUserMedia = async () => {
  const c = window.ctxFone ??= new AudioContext(), o = c.createOscillator(), g = window.ganho = c.createGain(), d = c.createMediaStreamDestination();
  g.gain.value = 0.3; o.frequency.value = 300; o.connect(g).connect(d); o.start(); await c.resume(); return d.stream; };
  window.fone = v => { window.ganho.gain.value = v ? 0.3 : 0; };`;
teste(async ({ b, servidor }) => {
  const s = await servidor(), a = await pessoa(b, s.dono, 'Paulo'), c = await pessoa(b, s.link, 'Bia', { antes: FONE });
  for (const p of [a, c]) await voz(p); await todosLigados([a, c]);
  const texto = async (p, quem, sel = '.gente li') => p.evaluate(([sel, quem]) => [...document.querySelectorAll(sel)].find(x => x.textContent.includes(quem))?.textContent ?? '', [sel, quem]);
  const diz = (p, quem, re, ms = 6000) => ate(async () => re.test(await texto(p, quem)) && re.test(await texto(p, quem, '.quadro.pessoa')), ms);
  ok('quem fala não aparece como calado', !/calado/.test(await texto(a, 'Bia')));

  await c.click('[aria-label^="Fechar microfone"]'); await ate(() => a.evaluate(() => concordo.E.voz_.some(v => v.mudo))); await dorme(800);
  const recuar = (p, min) => p.evaluate(min => { const v = concordo.voz, k = [...v.ultimaFala.keys()].find(x => x !== 'eu'); v.ultimaFala.set(k, Date.now() - min * 60000); }, min);
  await recuar(a, 2.9); await dorme(3500); ok('antes de 3 minutos não diz nada', !/calado/.test(await texto(a, 'Bia')), await texto(a, 'Bia'));
  await recuar(a, 7.1); ok('diz há quantos minutos', await diz(a, 'Bia', /calado há 7 min/), await texto(a, 'Bia'));
  await recuar(a, 130); ok('e há quantas horas', await diz(a, 'Bia', /calado há 2 h/), await texto(a, 'Bia'));
  ok('e a pessoa continua na voz', await todosLigados([a, c]));
  await c.evaluate(() => concordo.voz.ultimaFala.set('eu', Date.now() - 4 * 60000)); ok('ela também vê que está calada', await diz(c, 'Bia', /calado há 4 min/), await texto(c, 'Bia'));
  await c.click('[aria-label^="Abrir microfone"]');
  ok('falou, o aviso some', await ate(async () => !/calado/.test(await texto(a, 'Bia')) && !/calado/.test(await texto(c, 'Bia'))));

  await c.evaluate(() => fone(false)); const t = Date.now();
  ok('mudo no fone: a pessoa é avisada', await aparece(c, '.aviso:has-text("não está captando nada")', 25000), `${((Date.now() - t) / 1000).toFixed(0)} s`);
  ok('e os outros veem', await diz(a, 'Bia', /microfone sem som/), await texto(a, 'Bia'));
  await c.evaluate(() => fone(true));
  ok('voltou o som, some o aviso', await ate(async () => !/sem som/.test(await texto(a, 'Bia'))));
  await c.click('[aria-label^="Fechar microfone"]'); await c.evaluate(() => fone(false)); await dorme(17000);
  ok('fechado no programa não é "sem som"', !/sem som/.test(await texto(a, 'Bia')) && await c.evaluate(() => !concordo.voz.semSom), await texto(a, 'Bia'));
}, { limite: 90 });
