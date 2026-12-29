// Sobe a sala no runtime da Cloudflare (wrangler dev), igual ao que publicar.go envia, só que neste PC.
const { execFileSync, spawn } = require('child_process'), { randomBytes } = require('crypto'), fs = require('fs'), path = require('path');

exports.subir = (programa, porta, inspetor, dir) => {
  const mod = path.join(dir, 'mod'), arq = path.join(dir, 'segredos.json');
  if (!fs.existsSync(mod)) {
    fs.mkdirSync(mod);
    execFileSync(programa, ['-exportar-nuvem', mod]);
    fs.writeFileSync(arq, JSON.stringify({ CHAVE: randomBytes(16).toString('hex'), SEGREDO: randomBytes(32).toString('hex'), CONVITE: 'convitedeteste22', GRUPO: 'Concordo', VERSAO: 'teste' }));
  }
  const vars = JSON.parse(fs.readFileSync(arq));
  fs.writeFileSync(path.join(mod, 'wrangler.json'), JSON.stringify({
    name: 'concordo', main: 'worker.js', no_bundle: true, compatibility_date: '2026-12-01', vars,
    durable_objects: { bindings: [{ name: 'SALA', class_name: 'Sala' }] }, migrations: [{ tag: 'v1', new_sqlite_classes: ['Sala'] }],
    rules: [{ type: 'ESModule', globs: ['**/*.js'], fallthrough: false }, { type: 'Data', globs: ['**/*.bin'], fallthrough: false }],
  }));
  const proc = spawn(process.env.WRANGLER || 'wrangler', ['dev', '--port', porta, '--ip', '127.0.0.1', '--inspector-port', inspetor, '--persist-to', path.join(dir, 'do'), '--show-interactive-dev-session=false'],
    { cwd: mod, detached: true, env: { ...process.env, WRANGLER_SEND_METRICS: 'false', CI: '1', TMPDIR: dir } });
  return { proc, segredos: { chave: vars.CHAVE, convite: vars.CONVITE, passe: vars.SEGREDO } };
};
