# Plano do Ghostseat

Aplicativo de transmissão de tela para poucos amigos. O vídeo vai direto de um PC para o
outro. Um serviço pequeno só apresenta as pessoas.

## As quatro peças

| Peça | Pasta | O que faz |
| --- | --- | --- |
| Ponto de encontro | `server/` | Node.js puro, sem dependências nem banco. Cria salas, confere senha, repassa os dados de conexão e entrega a página. |
| Telas | `web/` | Uma interface só, em JavaScript puro, usada pelo navegador e pelo aplicativo. |
| Aplicativo | `app/` | Electron. Abre as telas e liga e desliga o motor. |
| Motor | `motor/` | Go, com partes do helper do Openlive. Captura, codifica uma vez e envia uma cópia para cada pessoa. |

## Como duas pessoas se conectam

1. Quem quer assistir manda um pedido pelo ponto de encontro, já com os seus endereços.
2. O motor de quem transmite responde do mesmo jeito.
3. Os dois PCs tentam todos os caminhos (rede local, IPv6, IPv4 pela internet) e usam o melhor.
4. Se nada funcionar em 10 segundos, a tela diz que a rede dessa pessoa não permitiu.

Só existe conexão com a transmissão que a pessoa está vendo. Fechar o quadro libera o upload
de quem transmite.

## Decisões

- **Quem assiste começa a conversa.** Poupa uma ida e volta pelo ponto de encontro.
- **Consultas HTTP curtas primeiro.** A troca fica num módulo só (`web/js/transporte.mjs`), para
  trocar por WebSocket ou por um repassador sem mexer no resto.
- **Sala na memória.** Cada pessoa guarda um comprovante cifrado pelo servidor. Se o processo
  reiniciar, o primeiro que voltar recria a sala, com a mesma senha e o mesmo lugar.
- **Transmitir só pelo aplicativo.** O servidor recusa a transmissão de quem está no navegador,
  pela origem do pedido, e não só pelo botão.
- **Motor separado da interface.** Ele abre ao transmitir e fecha depois. Se cair, a sala continua.
- **Som: na dúvida, silêncio.** Sem garantia de que o Discord ficou de fora, transmite sem som.

## Andamento

1. **Provar a conexão.** Feito, inclusive entre casas diferentes e no 4G.
2. **Linux.** Feito e usado de verdade, com a tela inteira e o Discord em chamada.
3. **Windows.** Feito. Testado em máquinas do GitHub, sem placa de vídeo de verdade.
4. **Câmera, configurações, visual e instaladores.** Feito. Os emotes ficaram como ideia.

O que ainda não foi testado de verdade está em [verificacoes.md](verificacoes.md).

## Riscos e o que fazer

| Risco | Saída |
| --- | --- |
| Os dois lados com CGNAT | Tentar IPv6 e abertura de passagem pelo motor. Se não der, mostrar o custo de um repassador. |
| A hospedagem desliga o processo sem uso | As consultas mantêm o processo ativo, e a sala se refaz sozinha. |
| Mais de um processo na hospedagem | Medir. Se houver, fixar as salas por processo sem banco. |
| Discord dentro do navegador | Não dá para separar do resto do navegador. Avisar antes. |
| Computador fraco | Teste rápido na primeira vez e redução aos poucos. |
