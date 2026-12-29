// Testes de ponta a ponta do Concordo: sobem uma sala de verdade e usam navegadores de verdade.
//
// Precisa de Go, Node 22 ou mais novo e Playwright (npm install --no-save playwright && npx playwright install chromium).
// Roda em Linux; no Mac deve rodar, mas ninguém testou. No Windows, use o WSL: lá o programa abre a janela em vez de só a sala.
//
//   node testes/todos.js               tudo, com a sala no PC
//   node testes/todos.js voz contas    só esses
//   NUVEM=1 node testes/todos.js       tudo, com a sala da nuvem (nuvem/worker.js) rodando aqui pelo wrangler
//   node testes/voz.js                 um só, com o detalhe na tela
//
// Variáveis: WRANGLER, o executável (sem ela, usa o do PATH). CONCORDO, um servidor já compilado; sem ela, compila sozinho.
// PORTAS (9200-9299). SILENCIO, minutos do teste de silêncio (1). GELO, segundos de internet travada (60).
// Q, qualidades de quadros.js. FOTOS, pasta onde ficam as fotos das telas. VER=1, mostra tudo.
// Cada linha diz ok ou FALHA, o arquivo, quantas provas passaram e o tempo; embaixo, o que falhou.
const { spawn } = require('child_process'), path = require('path');
const { programa, NUVEM } = require('./comum.js');
const TODOS = ['voz', 'chat', 'livre', 'contas', 'foto', 'aba', 'calado', 'registro', 'volta', 'soluco', 'pressa', 'cel', 'muitos', 'quadros', 'silencio'];
const pedidos = process.argv.slice(2).map(n => path.basename(n, '.js')), lista = pedidos.length ? pedidos : TODOS;

(async () => {
  const errados = lista.filter(n => !TODOS.includes(n));
  if (errados.length) { console.log(`Não existe: ${errados.join(', ')}. Há ${TODOS.join(', ')}.`); process.exit(2); }
  const env = { ...process.env, CONCORDO: programa() }, inicio = Date.now();
  let ruins = 0, agora;
  process.on('exit', () => agora?.kill('SIGTERM'));
  console.log(NUVEM ? 'Sala da nuvem' : 'Sala no PC');
  for (const n of lista) {
    const t = Date.now(); let saida = '';
    const codigo = await new Promise(r => {
      agora = spawn(process.execPath, [path.join(__dirname, n + '.js')], { env, stdio: ['ignore', 'pipe', process.env.VER ? 'inherit' : 'ignore'] });
      agora.stdout.on('data', d => { saida += d; if (process.env.VER) process.stdout.write(d); });
      agora.on('exit', c => r(c));
    });
    agora = null;
    const linhas = saida.split('\n'), boas = linhas.filter(l => l.startsWith('ok ')).length, mas = linhas.filter(l => l.startsWith('FALHA')).length;
    if (codigo) ruins++;
    console.log(`${codigo ? 'FALHA' : 'ok   '} ${n.padEnd(9)} ${String(boas).padStart(2)} de ${boas + mas}  ${String(Math.round((Date.now() - t) / 1000)).padStart(3)} s`);
    if (codigo) console.log(linhas.filter(l => l && !l.startsWith('ok ')).map(l => '        ' + l).join('\n') || `        saiu com ${codigo}`);
  }
  console.log(ruins ? `${ruins} de ${lista.length} falharam` : `Tudo certo em ${Math.round((Date.now() - inicio) / 60000)} min`);
  process.exit(ruins ? 1 : 0);
})();
