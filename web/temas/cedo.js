// Roda no <head>, antes de a tela aparecer, para a página já abrir no tema escolhido.
// O resto dos temas fica em ../temas.js.
try {
  const t = JSON.parse(localStorage.getItem('resenha.tema'));
  if (t && t !== 'auto') document.documentElement.dataset.tema = t;
} catch { /* navegação privada */ }
