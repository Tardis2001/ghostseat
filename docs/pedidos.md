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

## Do primeiro teste ao vivo, 27/12/2026

- **Barra de baixo** na ordem das chamadas do Discord: câmera com uma setinha para escolher qual, transmitir
  com opções, e sair, vermelho, separado. Copiar link fica no canto esquerdo e tela cheia no direito.
- **Um quadro por pessoa.** Quem transmite tem só a transmissão, com o nome nela. Quem não transmite tem a
  inicial. A câmera, se ligada, fica ao lado da transmissão. A ordem não muda quando alguém começa ou para.
- **Os próprios quadros** ficam um pouco apagados, só para a pessoa.
- **Mãozinha do mouse** no quadro ampliado, e clicar nele diminui.
- **Incluir o som de um navegador em chamada** já na janela de transmitir. Começa sempre desmarcado.
- **Trocar a tela ou janela** sem parar a transmissão, num menu que abre em cima do botão.
- **Sons curtos** para entrar, sair, transmitir e câmera, feitos por nós, com opção de desligar.
- **Janelinha** sempre por cima, que abre no canto superior direito da janela do Discord. A pessoa arrasta
  para onde quiser, e da próxima vez ela abre ali. Só usa a posição da janela dele, sem integração.
- **Código curto** de 6 letras e números, para ditar. O link continua existindo, e a senha vale nos dois.
- **Página do dono** com dois números: salas abertas e pessoas conectadas.

## Rodada de interface, 27/12/2026

- **Textos de baixo** nunca ficam atrás de um quadro, e o nome fica no canto dele.
- **Convite** com o código num cartão flutuante, no canto superior direito da sala. Some quando alguém entra
  e volta se a pessoa ficar sozinha. O código e o link continuam na barra de baixo.
- **Janela da câmera** com os dois campos, câmera e qualidade, visíveis desde que abre.

## Ideias para depois

- **Emotes.** Estavam na especificação e saíram desta versão por escolha do dono.

## Para rever antes da versão final

- Ligar ou não o código para criar salas. Hoje qualquer pessoa com o aplicativo cria uma sala neste
  ponto de encontro. A opção está pronta e desligada (`GHOSTSEAT_CODIGO_CRIACAO`), por escolha do dono.
