// O registro que a pessoa salva para descobrir por que caiu: tem as quedas e nada que seja segredo.
const { teste, ok, ate, dorme, cru, pessoa, voz, todosLigados, meio, SENHA, QUEDA } = require('./comum.js'), fs = require('fs');
teste(async ({ b, servidor }) => {
  const s = await servidor(), m = await meio(s.porta), a = await pessoa(b, s.dono, 'Paulo'), c = await pessoa(b, `${m.base}/#convite=${s.convite}`, 'Bia'), SEGREDO = 'encontro-na-praça-às-nove';
  const provas = []; for (const p of [a, c]) p.on('websocket', w => w.on('framesent', f => provas.push(...String(f.payload).match(/[0-9a-f]{64}/g) ?? [])));
  c.tolera = QUEDA;
  for (const p of [a, c]) { await p.fill('.escrever textarea', SEGREDO); await p.press('.escrever textarea', 'Enter'); await voz(p); }
  await todosLigados([a, c]);
  const errado = await cru(s, { modo: 'conta', nome: 'Bia', prova: 'ab'.repeat(32) }); await errado.espera('recusado');
  // Uma queda seca, com a rede cortada no meio, e uma sala que some: são os motivos que mais trazem endereço junto.
  m.cortar(); await dorme(2500); m.religar(); await ate(() => c.evaluate(() => concordo.rede.ligada), 15000);
  await c.click('.eu [aria-label="Ajustes"]'); await c.click('.janela button:has-text("Criar senha"), .janela button:has-text("Trocar a senha")');
  await c.fill('#conta-atual', SENHA); await c.fill('#conta-nova', SENHA + '9'); await c.click('.janela button[type=submit]'); await c.waitForSelector('.aviso:has-text("Senha trocada")');
  const d = await pessoa(b, `${m.base}/#convite=${s.convite}`, 'Duda'); d.tolera = QUEDA; await voz(d); await d.close(); await dorme(500);

  const salvar = async p => {
    await p.click('.eu [aria-label="Ajustes"]');
    const [arq] = await Promise.all([p.waitForEvent('download'), p.click('text=Salvar registro')]);
    await p.click('.janela [aria-label="Fechar"]');
    return { nome: arq.suggestedFilename(), texto: fs.readFileSync(await arq.path(), 'utf8') };
  };
  const guardado = async p => p.evaluate(() => Object.fromEntries(['token', 'convite', 'aparelho'].map(k => [k, JSON.parse(localStorage.getItem('resenha.' + k) ?? '""')])));
  const doDono = await salvar(a), daBia = await salvar(c);
  if (process.env.VER) console.log(doDono.texto, '\n\n', daBia.texto);
  ok('arquivo com data no nome', /^concordo-registro-\d{4}-\d\d-\d\d-\d\d-\d\d\.txt$/.test(doDono.nome), doDono.nome);
  ok('o dela tem a queda, a volta e a hora', /^\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\.\d{3}  aqui  caiu da sala \(/m.test(daBia.texto) && /aqui  voltou para a sala depois de \d/.test(daBia.texto));
  ok('e como a voz se ligou', /aqui  voz com Paulo: ligada em/.test(daBia.texto));
  ok('o do dono tem o que a sala viu dos outros', /sala  Bia caiu/.test(doDono.texto) && /sala  Bia voltou depois de/.test(doDono.texto) && /sala  Duda saiu/.test(doDono.texto));
  ok('só o dono recebe o registro da sala', !/  sala  /.test(daBia.texto));
  const quem = { 'texto de mensagem': [SEGREDO, 'encontro'], senha: [SENHA], prova: provas, convite: [s.convite, await a.evaluate(() => concordo.E.convite)], 'chave do dono': [s.chave], passe: [s.passe] };
  for (const p of [a, c]) for (const [k, v] of Object.entries(await guardado(p))) (quem[k] ??= []).push(v);
  for (const [k, vs] of Object.entries(quem)) { const v = vs.filter(Boolean); ok(`sem ${k}`, v.length && !v.some(x => (doDono.texto + daBia.texto).includes(x))); }
  // A linha do navegador fica de fora: a versão dele (141.0.0.0) parece um endereço.
  const linhas = (doDono.texto + '\n' + daBia.texto).split(/\r?\n/).filter(l => !l.startsWith('Mozilla/'));
  const ip = linhas.filter(l => /\b\d{1,3}(\.\d{1,3}){3}\b|::1|\b([0-9a-f]{1,4}:){4,}|\.local\b|https?:/i.test(l));
  ok('sem endereço de internet', !ip.length, ip.slice(0, 2).join(' | '));
  m.fechar();
}, { limite: 90 });
