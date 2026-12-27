// Os textos de erro, num lugar só. As regras de escrita estão em docs/ui-writing.md.
const ERRORS = {
  falta_nome: 'Digite seu nome.',
  sala_nao_existe: 'Sala não encontrada. Peça um novo link.',
  codigo_nao_existe: 'Sala não encontrada. Confira o código.',
  link_invalido: 'Código ou link inválido. O código tem 6 caracteres.',
  precisa_senha: 'Digite a senha da sala.',
  senha_errada: 'Senha incorreta. Tente novamente.',
  sala_cheia: 'Esta sala está cheia.',
  muitas_salas: 'O servidor atingiu o limite de salas. Tente novamente mais tarde.',
  devagar: 'Muitas tentativas. Aguarde um minuto e tente novamente.',
  precisa_codigo: 'Este servidor exige um código para criar salas.',
  removido: 'Quem criou a sala removeu você.',
  sala_acabou: 'Esta sala foi encerrada.',
  comprovante_invalido: 'Sua sessão expirou. Entre novamente pelo link.',
  motor: 'A transmissão foi interrompida por um erro. Tente novamente.',
  janela_fechou: 'Transmissão encerrada: a janela foi fechada.',
  captura_parou: 'Transmissão encerrada: a captura de tela parou. Tente novamente.',
  sem_codificador: 'Codificador H.264 não encontrado neste computador.',
  sem_captura: 'A captura de tela não é compatível com este sistema.',
  captura: 'Não foi possível iniciar a transmissão. Tente novamente.',
};
const OFFLINE = 'Sem conexão com o servidor. Verifique sua internet e tente novamente.';

/** 1 espectador, 3 espectadores. */
export const audience = (n) => (n === 1 ? '1 espectador' : `${n} espectadores`);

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
