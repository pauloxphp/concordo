// Senhas. A senha da pessoa nunca sai deste PC: aqui ela vira uma "prova", que é o
// que o servidor recebe. Descobrir a senha a partir da prova custa 600 mil contas por
// tentativa.
export async function provar(senha, sal) {
  const te = new TextEncoder();
  const k = await crypto.subtle.importKey('raw', te.encode(senha.normalize('NFC')), 'PBKDF2', false, ['deriveBits']);
  const b = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode('concordo/' + sal), iterations: 600000 }, k, 256);
  return [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
}

const FILAS = '01234567890 09876543210 qwertyuiop asdfghjkl abcdefghijklmnopqrstuvwxyz';
const COMUNS = new Set('senha123 senha1234 mudar123 concordo concordo123 brasil flamengo corinthians palmeiras password iloveyou minecraft'.split(' '));

// fraca recusa as senhas que alguém tentaria primeiro.
export function fraca(senha, nome) {
  const s = senha.toLowerCase();
  if ([...senha].length < 6) return 'A senha precisa de pelo menos 6 letras ou números.';
  if (s === nome.toLowerCase() || new Set(s).size < 3 || FILAS.includes(s) || COMUNS.has(s)) return 'Essa senha é fácil de adivinhar. Escolha outra.';
  return '';
}

// sortear faz uma senha provisória fácil de ditar: sem letras que se confundem.
export function sortear() {
  const letras = 'abcdefghjkmnpqrstuvwxyz23456789', b = crypto.getRandomValues(new Uint8Array(8));
  const s = [...b].map(x => letras[x % letras.length]).join('');
  return s.slice(0, 4) + '-' + s.slice(4);
}
