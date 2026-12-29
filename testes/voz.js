// Três pessoas na voz: som, mudo, tela, câmera, sair e voltar.
const { teste, ok, ate, aparece, dorme, pessoa, voz, ligacoes, todosLigados, mostrarTela, quadros } = require('./comum.js');
teste(async ({ b, servidor }) => {
  const s = await servidor();
  const [a, c, d] = [await pessoa(b, s.dono, 'Paulo'), await pessoa(b, s.link, 'Bia'), await pessoa(b, s.link, 'Caio Souza')];
  ok('endereço não mostra a chave', !a.url().includes('chave'));
  for (const p of [a, c, d]) await voz(p);
  ok('cada um ligado aos outros dois', await todosLigados([a, c, d]));
  ok('som chega nos outros', await ate(() => a.evaluate(() => [...concordo.voz.pares.keys()].some(k => concordo.voz.falando.has(k)))));
  await c.click('[aria-label^="Fechar microfone"]');
  ok('mudo aparece para os outros', await ate(() => a.evaluate(() => concordo.E.voz_.some(v => v.mudo))));
  ok('mudo corta o som', await ate(() => a.evaluate(() => !concordo.voz.falando.has(concordo.E.voz_.find(v => v.mudo).sid)), 4000)
    && await (async () => { for (let i = 0; i < 20; i++) { if (await a.evaluate(() => concordo.voz.falando.has(concordo.E.voz_.find(v => v.mudo).sid))) return false; await dorme(100); } return true; })());

  await mostrarTela(a);
  ok('botão Assistir aparece', await aparece(c, 'text=Assistir'));
  ok('ninguém recebe a tela sem pedir', await c.evaluate(() => [...document.querySelectorAll('.tela video')].every(v => !v.srcObject)));
  await c.click('text=Assistir');
  ok('vídeo da tela chega', await ate(async () => await quadros(c) > 20, 12000));
  const q = await quadros(c); await dorme(2000);
  ok('vídeo continua andando', await quadros(c) > q + 10, `${(await quadros(c) - q) / 2} quadros/s`);
  ok('plateia conta 1', await a.evaluate(() => concordo.voz.plateia()) === 1);
  ok('quem não pediu continua sem vídeo', !await quadros(d));
  ok('som da tela em estéreo combinado', await c.evaluate(() => [...concordo.voz.pares.values()].some(p => /stereo=1/.test(p.pc.remoteDescription.sdp))));

  const camera = p => p.evaluate(() => { const v = document.querySelector('.pessoa.com-video video'); return v?.videoWidth > 0 && !v.srcObject.getVideoTracks()[0].muted; });
  await a.click('[aria-label="Ligar câmera"]');
  ok('câmera chega nos dois', await ate(async () => await camera(c) && await camera(d), 10000));
  await a.click('[aria-label="Desligar câmera"]');
  ok('câmera some ao desligar', await ate(() => d.evaluate(() => !document.querySelector('.pessoa.com-video'))));
  await a.click('[aria-label="Ligar câmera"]');
  ok('câmera volta na segunda vez', await ate(() => camera(d), 10000));
  await a.click('[aria-label="Parar de mostrar a tela"]');
  ok('tela some para quem via', await ate(() => c.evaluate(() => !document.querySelector('.quadro.tela'))));
  await mostrarTela(a, 'texto'); await d.click('text=Assistir');
  ok('segunda transmissão chega em outra pessoa', await ate(async () => await quadros(d) > 5, 12000));

  await c.click('[aria-label="Sair da voz"]');
  ok('sair tira a pessoa', await ate(async () => await ligacoes(a) === 'connected'), await ligacoes(a));
  await voz(c);
  ok('voltar religa', await todosLigados([a, c, d]));
});
