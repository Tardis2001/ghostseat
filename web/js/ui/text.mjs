// Os textos de erro, num lugar só, em português simples.
const ERRORS = {
  falta_nome: 'Escreva o seu nome para entrar.',
  sala_nao_existe: 'Essa sala não existe mais. Peça um link novo.',
  link_invalido: 'Esse link não parece ser de uma sala. Confira se copiou inteiro.',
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

export const errorText = (e) => ERRORS[typeof e === 'string' ? e : e?.code] ?? OFFLINE;
