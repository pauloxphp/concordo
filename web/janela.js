// A janela da sala é do Edge; quem consegue deixá-la transparente ou por cima do jogo é
// o Concordo.exe. O recado vai no título, em caracteres que não aparecem:
//   U+2062  esta é a janela do Concordo
//   U+2063  uma vez para cada 10% de transparência (0 a 7)
//   U+2064  sempre por cima das outras
import { guarda } from './base.js';

export const noPrograma = () => { try { return !!sessionStorage.getItem('resenha.janela'); } catch { return false; } };
export const lerJanela = () => ({ transparencia: Math.max(0, Math.min(7, Number(guarda.ler('transparencia', 0)) || 0)), porCima: !!guarda.ler('porCima', false) });
let titulo = '';
export function porTitulo(t = titulo) {
  titulo = t;
  const { transparencia, porCima } = lerJanela();
  document.title = noPrograma() ? t + '\u2062' + '\u2063'.repeat(transparencia) + (porCima ? '\u2064' : '') : t;
}
export function mudarJanela({ transparencia, porCima }) {
  if (transparencia !== undefined) guarda.por('transparencia', transparencia);
  if (porCima !== undefined) guarda.por('porCima', porCima);
  porTitulo();
}
