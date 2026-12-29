// Foto da pessoa: pôr, aparecer para os outros em todo lugar, trocar, tirar e recusar o que não é imagem.
const { teste, ok, ate, aparece, dorme, cru, pessoa, voz, todosLigados, FOTOS } = require('./comum.js'), fs = require('fs'), path = require('path');
teste(async ({ b, servidor }) => {
  const s = await servidor(), a = await pessoa(b, s.dono, 'Paulo'), c = await pessoa(b, s.link, 'Bia');
  const imagem = async (nome, cor, l, al) => { const u = await c.evaluate(([cor, l, al]) => { const t = document.createElement('canvas'); t.width = l; t.height = al; const x = t.getContext('2d'); x.fillStyle = cor; x.fillRect(0, 0, l, al); return t.toDataURL('image/png'); }, [cor, l, al]); const arq = path.join(FOTOS, nome); fs.writeFileSync(arq, Buffer.from(u.split(',')[1], 'base64')); return arq; };
  const vermelha = await imagem('vermelha.png', '#e02020', 1600, 900), azul = await imagem('azul.png', '#2040e0', 500, 800), nada = path.join(FOTOS, 'nao-e-foto.png'); fs.writeFileSync(nada, 'isto é só texto');
  const diz = async (p, t) => { await p.fill('.escrever textarea', t); await p.press('.escrever textarea', 'Enter'); await aparece(a, `.msg:has-text("${t}")`); };
  await diz(c, 'antes da foto'); await diz(a, 'oi'); // mensagens seguidas da mesma pessoa mostram a foto uma vez só
  // ver diz a cor do meio da foto que aparece naquele lugar, ou '' se não há foto pronta.
  const ver = (p, seletor) => p.evaluate(sel => { const i = document.querySelector(sel); if (!i?.matches?.('img') || !i.complete || !i.naturalWidth) return ''; const t = document.createElement('canvas'); t.width = t.height = 1; const x = t.getContext('2d'); x.drawImage(i, 0, 0, 1, 1); const [r, , bl] = x.getImageData(0, 0, 1, 1).data; return r > bl + 80 ? 'vermelha' : bl > r + 80 ? 'azul' : 'outra'; }, seletor);
  const lugar = { lista: () => marcar(a, '.pessoas li', 'Bia'), conversa: () => marcar(a, '.msg', 'depois da foto'), antiga: () => marcar(a, '.msg', 'antes da foto'), canal: () => marcar(a, '.gente li', 'Bia'), palco: () => marcar(a, '.quadro.pessoa', 'Bia') };
  async function marcar(p, sel, texto) { await p.evaluate(([sel, texto]) => { document.querySelectorAll('[data-prova]').forEach(x => x.removeAttribute('data-prova')); [...document.querySelectorAll(sel)].find(x => x.textContent.includes(texto))?.querySelector('.avatar')?.setAttribute('data-prova', ''); }, [sel, texto]); return ver(p, '[data-prova]'); }
  const em = (onde, cor) => ate(async () => await lugar[onde]() === cor);
  const por = arq => c.setInputFiles('.janela input[type=file]', arq);

  await c.click('.eu [aria-label="Ajustes"]'); await por(vermelha);
  ok('a própria pessoa vê a foto', await ate(async () => await ver(c, '.foto-atual img') === 'vermelha'));
  await c.click('.janela [aria-label="Fechar"]');
  ok('os outros veem na lista', await em('lista', 'vermelha'));
  await diz(c, 'depois da foto');
  ok('na conversa', await em('conversa', 'vermelha'));
  ok('e nas mensagens que já estavam na tela', await em('antiga', 'vermelha'));
  for (const p of [a, c]) await voz(p); await todosLigados([a, c]);
  ok('na lista da voz', await em('canal', 'vermelha'));
  ok('e no palco', await em('palco', 'vermelha'));
  const velha = await a.evaluate(() => [...concordo.E.pessoas.values()].find(p => p.nome === 'Bia').foto);

  await c.click('.eu [aria-label="Ajustes"]'); await por(azul);
  ok('trocar muda para todos', await em('canal', 'azul') && await em('palco', 'azul'));
  ok('a foto antiga é apagada da sala', (await fetch(`${s.base}/arquivo/${velha}/foto`)).status === 404);
  await por(nada);
  ok('o que não é imagem é recusado', await aparece(c, '.aviso:has-text("não é uma imagem")'));
  ok('e a foto continua', await em('canal', 'azul'));

  // Sem a página no meio: a sala também confere.
  const token = await c.evaluate(() => JSON.parse(localStorage.getItem('resenha.token'))), texto = await (await fetch(`${s.base}/enviar?nome=foto.png`, { method: 'POST', headers: { 'X-Token': token }, body: 'isto é só texto' })).json();
  const x = await cru(s, { token }), foto = await a.evaluate(() => [...concordo.E.pessoas.values()].find(p => p.nome === 'Bia').foto);
  x.mandar('perfil', { nome: 'Bia', cor: 0, foto: texto.id });
  ok('a sala recusa um arquivo que não é imagem', /não serve de foto/.test((await x.espera('aviso'))?.texto) && await a.evaluate(f => [...concordo.E.pessoas.values()].find(p => p.nome === 'Bia').foto === f, foto)); x.fechar();

  await c.click('.janela button:has-text("Tirar")');
  const semFoto = () => a.evaluate(() => { const l = [...document.querySelectorAll('.gente li')].find(x => x.textContent.includes('Bia')); return l && !l.querySelector('img') && l.querySelector('.avatar').textContent === 'B'; });
  ok('tirar volta para a inicial do nome', await ate(semFoto));
  ok('e a foto some da sala', (await fetch(`${s.base}/arquivo/${foto}/foto`)).status === 404);
  await voz(a, 'geral'); await dorme(500);
  ok('nenhuma foto quebrada na conversa', await a.evaluate(() => [...document.querySelectorAll('img.avatar')].every(i => i.complete && i.naturalWidth)) );
}, { limite: 90 });
