// The error texts, in a single place. The writing rules are in docs/ui-writing.md.
const ERRORS = {
  name_missing: 'Digite seu nome.',
  room_not_found: 'Sala não encontrada. Peça um novo link.',
  code_not_found: 'Sala não encontrada. Confira o código.',
  bad_link: 'Código ou link inválido. O código tem 6 caracteres.',
  password_needed: 'Digite a senha da sala.',
  wrong_password: 'Senha incorreta. Tente novamente.',
  room_full: 'Esta sala está cheia.',
  too_many_rooms: 'O servidor atingiu o limite de salas. Tente novamente mais tarde.',
  slow_down: 'Muitas tentativas. Aguarde um minuto e tente novamente.',
  create_code_needed: 'Este servidor exige um código para criar salas.',
  removed: 'Quem criou a sala removeu você.',
  room_ended: 'Esta sala foi encerrada.',
  bad_token: 'Sua sessão expirou. Entre novamente pelo link.',
  bad_server: 'Endereço inválido. Ele precisa começar com https://.',
  no_server: 'Nenhum servidor do Ghostseat respondeu neste endereço.',
  keyword_needed: 'Digite a palavra-chave do seu grupo.',
  wrong_keyword: 'Palavra-chave incorreta. Confira e tente novamente.',
  group_full: 'Este grupo atingiu o limite de pessoas. Fale com quem enviou a palavra-chave.',
  blocked: 'Este dispositivo não tem mais acesso a este servidor.',
  pass_in_use: 'Este acesso já está em uso em uma sala. Saia dela e tente novamente.',
  no_access: 'Seu acesso a este servidor foi removido.',
  engine: 'A transmissão foi interrompida por um erro. Tente novamente.',
  window_closed: 'Transmissão encerrada: a janela foi fechada.',
  capture_stalled: 'Transmissão encerrada: a captura de tela parou. Tente novamente.',
  no_encoder: 'Codificador H.264 não encontrado neste computador.',
  no_capture: 'A captura de tela não é compatível com este sistema.',
  capture: 'Não foi possível iniciar a transmissão. Tente novamente.',
};
const OFFLINE = 'Sem conexão com o servidor. Verifique sua internet e tente novamente.';

/** 1 espectador, 3 espectadores. */
export const audience = (n) => (n === 1 ? '1 espectador' : `${n} espectadores`);

/** The short code in two groups, easier to dictate: K7M 2QX. */
export const spell = (short) => (short ?? '').toUpperCase().replace(/^(...)(...)$/, '$1 $2');

/** Duration as on a call timer: 0:07, 12:34, 1:02:03. */
export function duration(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const two = (n) => String(n).padStart(2, '0');
  const [h, m] = [Math.floor(s / 3600), Math.floor(s / 60) % 60];
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
}

export const errorText = (e) => ERRORS[typeof e === 'string' ? e : e?.code] ?? OFFLINE;
