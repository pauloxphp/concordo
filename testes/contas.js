// Conta: criar, voltar sem digitar nada, entrar de outro aparelho, errar, trocar, esquecer e sair.
const { teste, ok, ate, aparece, dorme, cru, perfil, vigiar, pessoa, preencher, dentro, voz, todosLigados, lista, NUVEM, SENHA } = require('./comum.js');
const fs = require('fs'), path = require('path'), { createHash } = require('crypto');
const nome = p => p.evaluate(() => concordo.E.pessoas.get(concordo.E.eu)?.nome);
const entrarCom = async (p, quem, senha) => { await p.waitForSelector('#nome'); if (!await p.$('.abas [aria-pressed=true]:has-text("Já tenho conta")')) await p.click('text=Já tenho conta'); await preencher(p, quem, senha); };
const lido = (p, t) => aparece(p, `.erro:has-text("${t}")`, 6000);

// trocarSenha usa a janela dos Ajustes, como a pessoa faria.
async function trocarSenha(p, nova, atual) {
  await p.click('.eu [aria-label="Ajustes"]'); await p.click(`.janela button:has-text("${atual ? 'Trocar a senha' : 'Criar senha'}")`);
  if (atual) await p.fill('#conta-atual', atual);
  await p.fill('#conta-nova', nova); await p.click('.janela button[type=submit]');
}

async function sairDaConta(p) { await p.click('.eu [aria-label="Ajustes"]'); await p.click('text=Sair da conta'); await p.click('.janela.pequena .perigo'); return aparece(p, '#senha'); }

teste(async ({ servidor, abrir }) => {
  const s = await servidor();
  const dono = await cru(s, { chave: s.chave, nome: 'Dono' }); dono.mandar('entrada', { livre: false }); // daqui em diante, só com convite ou conta

  // Navegador de verdade, com pasta própria: fecha, abre e continua dentro.
  let n = await perfil('bia'), p = vigiar(n.pages()[0], 'Bia');
  await p.goto(s.link); await preencher(p, 'Bia'); await dentro(p);
  await n.close(); n = await perfil('bia'); p = vigiar(n.pages()[0], 'Bia de novo');
  await p.goto(s.base); await dentro(p);
  ok('fechar e abrir o navegador: já está dentro, com o mesmo nome', await nome(p) === 'Bia' && !await p.$('#senha'));
  await n.close();

  // As senhas dependem do sal da sala: se ele faltar ou mudar, ninguém entra de novo com a senha certa.
  const sal = async () => (await (await fetch(s.base + '/entrada')).json()).sal, antes = await sal();
  dono.fechar(); await s.parar(); await s.ligar();
  ok('sala nova já nasce com o sal das senhas, que não muda quando ela reabre', antes.length >= 16 && antes === await sal());
  const b = await abrir(), a = await pessoa(b, s.dono); await dentro(a);
  await trocarSenha(a, 'chuva-de-verao');
  ok('dono cria senha numa sala nova', await aparece(a, '.aviso:has-text("Pronto")'));

  const cel = await pessoa(b, s.base); await entrarCom(cel, 'bia', SENHA);
  ok('outro aparelho entra com nome e senha, sem convite, com a sala reaberta', await aparece(cel, '.sala') && await nome(cel) === 'Bia');
  const x = await pessoa(b, s.link);
  await preencher(x, 'BIA', 'outra-senha-9'); ok('nome já tomado', await lido(x, 'Esse nome já tem conta'));
  await preencher(x, 'Caio'); await dentro(x);

  const y = await pessoa(b, s.base);
  for (let i = 0; i < 5; i++) { await entrarCom(y, 'Caio', 'errada-' + i); if (!i) ok('senha errada', await lido(y, 'Nome ou senha errados')); else await dorme(1600); }
  await entrarCom(y, 'Caio', SENHA); ok('depois de 5 erros, nem a senha certa entra', await lido(y, 'Muitas senhas erradas'));
  await x.reload(); ok('quem já estava dentro não é travado', await aparece(x, '.sala'));
  await sairDaConta(x); await entrarCom(x, 'Caio', SENHA); ok('nem o aparelho que já era dele', await aparece(x, '.sala'));

  // Esqueceu: o dono sorteia uma senha provisória.
  if (!await a.evaluate(() => concordo.E.lateral)) await a.click('[aria-label="Pessoas"]');
  await a.click('[aria-label="Senha nova para Caio"]'); await a.click('.janela .perigo');
  const provisoria = await (await a.waitForSelector('.provisoria')).textContent(); await a.click('.janela [aria-label="Fechar"]');
  await entrarCom(y, 'Caio', provisoria); ok('senha provisória do dono funciona e destrava', await aparece(y, '.sala'));
  await x.reload(); ok('e o aparelho antigo pede a senha nova', await aparece(x, '#senha'));
  await entrarCom(x, 'Caio', SENHA); ok('a senha esquecida não vale mais', await lido(x, 'Nome ou senha errados'));

  // Trocar a senha.
  const pc = await pessoa(b, s.base); await entrarCom(pc, 'Bia', SENHA); await dentro(pc);
  await trocarSenha(pc, 'lua-verde-22', 'nao-e-essa'); ok('senha atual errada não troca', await aparece(pc, '.erro:has-text("A senha atual está errada")'));
  await pc.click('.janela [aria-label="Fechar"]'); await trocarSenha(pc, 'lua-verde-22', SENHA);
  ok('troca a senha', await aparece(pc, '.aviso:has-text("Senha trocada")'));
  ok('o outro aparelho sai na hora e diz por quê', await lido(cel, 'A senha desta conta mudou'));
  await entrarCom(cel, 'Bia', 'lua-verde-22'); ok('e entra com a nova', await aparece(cel, '.sala'));
  await pc.reload(); ok('este aparelho continua dentro', await aparece(pc, '.sala') && await nome(pc) === 'Bia');

  // Sair da conta no meio da voz.
  for (const q of [a, pc]) await voz(q); await todosLigados([a, pc]);
  ok('sair da conta volta para a entrada', await sairDaConta(pc));
  ok('e some da voz na hora', await ate(async () => !(await lista(a)).includes('Bia'), 3000), (await lista(a)).join());
  await pc.reload(); ok('e continua fora depois de reabrir', await aparece(pc, '#senha') && !await pc.$('.sala'));
  ok('os outros aparelhos dela continuam dentro', await cel.evaluate(() => concordo.rede.ligada));

  // Convidado que cria conta sem sair da voz.
  const v = await pessoa(b, s.link); await v.click('text=Entrar como convidado'); await dentro(v); await voz(v);
  const sidDono = await a.evaluate(() => concordo.voz.sid), ligado = () => v.evaluate(k => concordo.voz.pares.get(k)?.pc.connectionState === 'connected' && concordo.voz.pares.get(k).pc === (window.pc ??= concordo.voz.pares.get(k).pc), sidDono);
  await ate(ligado);
  await v.click('.pedido button:has-text("Criar conta")'); await v.fill('#conta-nome', 'Duda'); await v.fill('#conta-nova', SENHA); await v.click('.janela button[type=submit]');
  ok('convidado vira conta', await ate(async () => (await lista(a)).includes('Duda')), (await lista(a)).join());
  ok('sem sair da voz', await ligado());
  await entrarCom(x, 'Duda', SENHA); ok('e entra em outro aparelho', await aparece(x, '.sala'));
  await b.close(); await s.parar();

  // Sala e pessoa da versão antiga: só um token no navegador, nenhuma conta, nenhum sal.
  const token = 'tokendaversaoantiga', velha = c => ({ ...c, grupo: 'Resenha', marca: undefined, sal: undefined, sal_das_senhas: undefined, pessoas: [{ id: '0011223344556677', nome: 'Edu', cor: 3, dono: false, senhas: [createHash('sha256').update(token).digest('hex')] }] });
  const t = await servidor(); await t.parar(); envelhecer(t.dir, velha); await t.ligar();
  const b2 = await abrir(), edu = await pessoa(b2, t.base, null, { antes: `if (!localStorage.getItem('resenha.token')) { localStorage.setItem('resenha.token', '"${token}"'); localStorage.setItem('resenha.nome', '"Edu"'); }` });
  ok('quem é da versão antiga entra direto, com o nome dele', await aparece(edu, '.sala') && await nome(edu) === 'Edu');
  ok('e o grupo já se chama Concordo', await ate(async () => /Concordo/.test(await edu.textContent('.grupo'))));
  await edu.click('.pedido button:has-text("Criar senha")'); await edu.fill('#conta-nova', SENHA); await edu.click('.janela button[type=submit]');
  ok('e cria a senha dele', await aparece(edu, '.aviso:has-text("Pronto")'));
  await edu.reload(); ok('continua dentro', await aparece(edu, '.sala'));
  const outro = await pessoa(b2, t.base); await entrarCom(outro, 'Edu', SENHA); ok('e entra em outro aparelho', await aparece(outro, '.sala') && await nome(outro) === 'Edu');
}, { limite: 200, tela: null });

// envelhecer reescreve o que a sala guardou, como a versão antiga teria deixado.
function envelhecer(dir, muda) {
  if (!NUVEM) { const arq = path.join(dir, 'sala.json'); fs.writeFileSync(arq, JSON.stringify(muda(JSON.parse(fs.readFileSync(arq))))); return; }
  const pasta = path.join(dir, 'do'), arq = fs.readdirSync(pasta, { recursive: true }).find(f => /-Sala.*[0-9a-f]{64}\.sqlite$/.test(f));
  const { DatabaseSync } = require('node:sqlite'), db = new DatabaseSync(path.join(pasta, arq));
  const { v } = db.prepare("SELECT v FROM conf WHERE k = 'sala'").get();
  db.prepare("UPDATE conf SET v = ? WHERE k = 'sala'").run(JSON.stringify(muda(JSON.parse(v)))); db.close();
}
