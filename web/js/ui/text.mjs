// Os textos de erro, num lugar só, em português simples.
const ERRORS = {
  falta_nome: 'Escreva o seu nome para entrar.',
  sala_nao_existe: 'Essa sala não existe mais. Peça um link novo.',
  codigo_nao_existe: 'Nenhuma sala com esse código. Confira as letras e os números.',
  link_invalido: 'Isso não parece um código nem um link de sala. O código tem 6 letras e números.',
  precisa_senha: 'Essa sala tem senha.',
  senha_errada: 'Senha errada. Tente de novo.',
  sala_cheia: 'A sala está cheia.',
  muitas_salas: 'Há salas demais abertas agora. Tente daqui a pouco.',
  devagar: 'Muitas tentativas seguidas. Espere um minuto e tente de novo.',
  precisa_codigo: 'Para criar uma sala aqui é preciso um código.',
  removido: 'Quem criou a sala tirou você dela.',
  sala_acabou: 'Essa sala acabou.',
  comprovante_invalido: 'A sala foi encerrada. Entre de novo pelo link.',
  motor: 'A transmissão parou de funcionar. Tente de novo.',
  janela_fechou: 'A transmissão terminou porque a janela foi fechada.',
  captura_parou: 'A tela parou de mandar imagem, e a transmissão terminou. Tente de novo.',
  sem_codificador: 'Falta neste computador a peça que prepara o vídeo (H.264).',
  sem_captura: 'Ainda não dá para transmitir a tela neste sistema.',
  captura: 'Não foi possível começar a transmissão. Tente de novo.',
};
const OFFLINE = 'Sem conexão com o ponto de encontro. Confira a sua internet e tente de novo.';

/** O código curto em dois grupos, mais fácil de ditar: K7M 2QX. */
export const spell = (short) => (short ?? '').toUpperCase().replace(/^(...)(...)$/, '$1 $2');

/** Duração como num relógio de chamada: 0:07, 12:34, 1:02:03. */
export function duration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n) => String(n).padStart(2, '0');
  const [h, m] = [Math.floor(s / 3600), Math.floor(s / 60) % 60];
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

export const errorText = (e) => ERRORS[typeof e === 'string' ? e : e?.code] ?? OFFLINE;
