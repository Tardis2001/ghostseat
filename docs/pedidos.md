# Pedidos sobre as telas

Vieram depois da especificação, em 27/12/2026. Entram junto com o acabamento.

- **Referência:** funcionar parecido com as chamadas e transmissões do Discord, sem copiar a marca.
- **Confirmar antes de:** sair da sala, parar de transmitir, fechar o aplicativo transmitindo, tirar
  alguém da sala e ligar a câmera (a prévia com um botão já serve). O resto é um clique só.
- **"Transmitindo"** no lugar de "ao vivo".
- **Todo participante é um quadro**, mesmo quem só assiste: a inicial dele no círculo.
- **Clicar num quadro** o leva para o centro, ocupando a maior parte da janela. Os outros viram
  miniaturas em cima. Tela cheia é um botão separado.
- **Quem está conectado** aparece sobre o vídeo e pode ser escondido.
- **Animações rápidas e leves:** o quadro clicado desliza até o centro; entrar, sair e carregar também
  têm movimento. São o primeiro corte quando faltar recurso, e somem para quem pediu menos movimento
  no sistema.
- **Volume** fácil de achar em cada transmissão, com ícone de som e um clique para silenciar.
- **Prévia da própria tela** para quem transmite, sem som. Pedido importante.

- **Cliques:** um botão responde em qualquer ponto dele, nunca aciona o quadro de trás, e cliques
  seguidos não se perdem. `testes/cliques.mjs` confere isso.

## Ideias para depois

- **Emotes.** Estavam na especificação e saíram desta versão por escolha do dono.

## Para rever antes da versão final

- Ligar ou não o código para criar salas. Hoje qualquer pessoa com o aplicativo cria uma sala neste
  ponto de encontro. A opção está pronta e desligada (`GHOSTSEAT_CODIGO_CRIACAO`), por escolha do dono.
