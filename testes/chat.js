// Conversa, arquivos, nomes e canais; a sala que fecha e abre; a segunda aba; remover e perdoar alguém.
const { teste, ok, ate, aparece, dorme, pessoa, preencher, voz, todosLigados, FOTOS, QUEDA } = require('./comum.js'); const fs = require('fs'), path = require('path');
teste(async ({ b, servidor }) => {
  const s = await servidor(), a = await pessoa(b, s.dono, 'Paulo'), c = await pessoa(b, s.link, 'Bia');
  const diz = async (p, t) => { await p.fill('.escrever textarea', t); await p.press('.escrever textarea', 'Enter'); };
  await diz(a, 'Fala! Bora **jogar** hoje? *umas 21h*');
  ok('negrito', await aparece(c, '.msg strong'));
  await c.type('.escrever textarea', 'Bora');
  ok('digitando aparece', await ate(async () => /Bia está digitando/.test(await a.textContent('.digitando'))));
  await c.press('.escrever textarea', 'Enter');
  await diz(c, 'olha isso https://exemplo.com/a_(b)?x=1. e `npm start`');
  ok('link certo', await ate(() => a.evaluate(() => document.querySelector('.texto a')?.href === 'https://exemplo.com/a_(b)?x=1')));
  for (const x of ['<img src=x onerror="window.furo=1">', '<script>window.furo=1</script>', 'javascript:alert(1) https://x.com/"onmouseover="furo=1']) await diz(c, x);
  await ate(() => a.evaluate(() => document.querySelectorAll('.msg').length >= 6));
  await dorme(300);
  ok('código em mensagem não executa', await a.evaluate(() => document.querySelectorAll('.msg').length >= 6 && !window.furo && !document.querySelector('.texto img, .texto script')));

  const foto = path.join(FOTOS, 'chat-print.png'), nota = path.join(FOTOS, 'nota.txt');
  await a.screenshot({ path: foto }); fs.writeFileSync(nota, 'conteudo'.repeat(3000));
  await a.setInputFiles('input[type=file]', [foto, nota]);
  await a.waitForFunction(() => document.querySelectorAll('.peca.pronta').length === 2);
  await a.fill('.escrever textarea', 'print de ontem'); await a.click('[aria-label="Enviar"]');
  ok('imagem abre no chat do outro', await ate(() => c.evaluate(() => document.querySelector('.imagem img')?.naturalWidth > 100)));
  const [dl] = await Promise.all([c.waitForEvent('download'), c.click('a.arquivo')]);
  ok('arquivo baixa inteiro', fs.statSync(await dl.path()).size === 24000 && dl.suggestedFilename() === 'nota.txt', dl.suggestedFilename());
  await a.evaluate(async () => {
    const cv = document.createElement('canvas'); cv.width = 300; cv.height = 120; cv.getContext('2d').fillRect(0, 0, 300, 120);
    const dt = new DataTransfer(); dt.items.add(new File([await new Promise(r => cv.toBlob(r))], 'colada.png', { type: 'image/png' }));
    document.querySelector('.escrever textarea').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  });
  ok('colar imagem funciona', await aparece(a, '.peca.pronta'));
  await a.click('[aria-label="Tirar arquivo"]');

  await voz(c, 'prints e links');
  await diz(a, 'mensagem para canal fechado');
  ok('canal com novidade fica marcado', await ate(() => c.evaluate(() => [...document.querySelectorAll('.canal.nova')].some(x => /geral/.test(x.textContent)))));
  await voz(c, 'geral');
  ok('abrir tira a marca', await ate(() => c.evaluate(() => !document.querySelector('.canal.nova'))));
  const dela = c.locator('.msg', { hasText: 'Bora' }).last(); await dela.hover(); await dela.locator('.apagar').click(); await c.click('.janela .perigo');
  ok('apagar some para os dois', await ate(() => a.evaluate(() => ![...document.querySelectorAll('.texto')].some(x => x.textContent === 'Bora'))));
  ok('ela não vê lixeira na mensagem dele', await c.evaluate(() => !document.querySelector('.msg:first-of-type .apagar')));

  await a.click('.grupo'); await a.click('text=Mudar o nome do grupo'); await a.fill('#campo-pergunta', 'Resenha dos Cria'); await a.press('#campo-pergunta', 'Enter');
  ok('nome do grupo muda para todos', await ate(async () => /Cria/.test(await c.textContent('.grupo'))));
  await c.click('[aria-label="Criar canal de voz"]'); await c.fill('#campo-pergunta', 'Filme'); await c.press('#campo-pergunta', 'Enter');
  ok('canal novo aparece para todos', await ate(async () => /Filme/.test(await a.textContent('.canais'))));
  await a.click('.eu [aria-label="Ajustes"]'); await a.click('text=Testar microfone');
  ok('medidor do microfone mexe', await ate(() => a.evaluate(() => document.querySelector('meter').value > 0.05)));
  ok('lista de aparelhos', await a.evaluate(() => document.querySelector('#aj-mic').options.length) > 1);
  await a.fill('#aj-nome', 'Paulão'); await a.click('.janela [aria-label="Fechar"]');
  ok('nome novo aparece', await ate(async () => /Paulão/.test(await c.textContent('.lateral'))));

  // A sala fecha e abre com gente na voz. A faixa só aparece se a queda passar de 3 segundos.
  for (const p of [a, c]) { p.tolera = QUEDA; await voz(p); }
  await todosLigados([a, c]);
  await a.evaluate(() => {
    const q = document.querySelector('.queda'); let t; window.faixa = 0;
    concordo.rede.addEventListener('caiu', () => { t ??= Date.now(); }, { once: true });
    new MutationObserver(() => { if (!q.hidden) window.faixa ||= Date.now() - t; }).observe(q, { attributes: true });
  });
  await s.parar();
  await dorme(1500);
  ok('queda curta não assusta', await a.evaluate(() => !concordo.rede.ligada && document.querySelector('.queda').hidden));
  const faixa = await ate(() => a.evaluate(() => window.faixa), 12000);
  ok('aviso de queda aparece uns 3 segundos depois', faixa > 2500 && faixa < 4500, `${(faixa / 1000).toFixed(1)} s`);
  await s.ligar();
  ok('reconecta sozinho e a voz volta', await ate(() => a.evaluate(() => concordo.rede.ligada && document.querySelector('.queda').hidden), 20000) && await ate(() => c.evaluate(() => concordo.rede.ligada), 20000) && await todosLigados([a, c]));
  ok('os dois voltam para a lista da voz', await ate(() => a.evaluate(() => concordo.E.voz_.length === 2)));
  await voz(a, 'geral');
  ok('conversa continua lá', await ate(() => a.evaluate(() => document.querySelectorAll('.msg').length >= 7)));

  const a2 = await a.context().newPage(); await a2.goto(s.base); await a2.waitForSelector('.canal'); await voz(a2);
  ok('segunda aba assume a voz', await ate(async () => await a.evaluate(() => !concordo.voz.canal) && await a2.evaluate(() => !!concordo.voz.canal)), JSON.stringify([await a.evaluate(() => concordo.voz.canal), await a2.evaluate(() => concordo.voz.canal), await a.evaluate(() => concordo.E.voz_)]));
  await a2.close();

  await voz(a, 'geral');
  if (!await a.evaluate(() => concordo.E.lateral)) await a.click('[aria-label="Pessoas"]');
  await a.click('[aria-label="Remover Bia"]'); await a.click('.janela .perigo');
  ok('remover tira da sala', await aparece(c, 'text=Você foi removido'));
  const novo = await a.evaluate(() => concordo.E.convite);
  await c.goto(`${s.base}/?x#convite=${novo}`); await preencher(c, 'Bia');
  ok('aparelho removido não volta nem com convite novo', await aparece(c, 'text=Você foi removido desta sala'));
  const d = await pessoa(b, s.link); await preencher(d, 'Bia');
  ok('convite antigo não serve mais', await aparece(d, 'text=Esse convite não vale mais'));
  await d.fill('#convite', `${s.base}/#convite=${novo}`); await preencher(d, 'Duda');
  ok('convite novo, colado como link, serve', await aparece(d, '.sala'));
  await a.click('.grupo'); await a.click('text=Perdoar quem foi removido'); await a.click('.janela .perigo');
  await ate(() => a.evaluate(() => concordo.E.barrados === 0));
  await c.goto(`${s.base}/?y#convite=${novo}`); await preencher(c, 'Bia');
  ok('perdoado volta a entrar', await aparece(c, '.sala'));
});
