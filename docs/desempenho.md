# Desempenho

Somando todos os processos de cada aplicativo. A memória é a PSS (o que é dividido entre processos
conta uma vez). O processador é a parte usada do computador inteiro.

Como repetir: `node testes/medir-etapa.mjs` (o nosso) e `node scripts/medir.mjs <nome>` (outro).

## Versão completa, 27/12/2026

PC de desenvolvimento: 16 núcleos lógicos, 32 GB, RX 9060 XT, Nobara com KDE. Imagem de teste em
movimento, capturada e codificada de verdade pela placa.

| Situação | Memória | Processador |
| --- | --- | --- |
| Parado na sala | 208 MB | 0,02% |
| Assistindo 1 transmissão em 720p60 | 237 MB | 1,1% |
| Assistindo 2 | 245 MB | 1,4% |
| Transmitindo em 720p60 para 2, sem prévia | 335 MB | 1,4% |
| Transmitindo em 1080p60 para 2, sem prévia | 319 MB | 1,6% |
| Transmitindo em 720p60 para 2, com prévia | 357 MB | 2,5% |
| Assistindo 2 e transmitindo para 2, com prévia | 349 MB | 3,9% |
| Parado na sala, depois de tudo | 240 MB | 0,04% |

| Para comparar, no mesmo PC | Memória | Processador |
| --- | --- | --- |
| Discord aberto | 944 MB | 0,04% |
| gpu-screen-recorder gravando em 60 quadros (só grava, sem janela nem rede) | 107 MB | 0,4% |

**Metas.** Parado, gasta menos que o Discord. Os tetos (500 MB parado, 1 GB transmitindo e assistindo a
2) foram cumpridos com folga.

**20 minutos seguidos** transmitindo uma e assistindo a outra: 380 MB no começo, 392 aos 5 minutos, 394
aos 10 e 394 aos 15. A memória parou de crescer. A especificação pedia uma hora, e o dono preferiu
encerrar aos 20 minutos.

**O que estes números não dizem.**

- A janela não estava na tela, e o vídeo foi decodificado no processador. Com a janela aberta, a placa
  faz parte desse trabalho.
- Ninguém mediu quantos quadros um jogo perde, nem o PC fraco de referência (i3, 8 GB, vídeo integrado).
- O OBS não foi medido: ele abriria janelas no computador do dono. O gravador acima usa o mesmo
  codificador.

**Onde ainda dá para economizar.** O gravador não tira a imagem da placa em nenhum momento. Nós a
passamos uma vez pela memória, cerca de 1% do processador, porque o caminho direto entre o OpenGL e o
codificador não funcionou aqui. O caminho a tentar é a captura ir direto ao conversor da própria VA-API,
sem o OpenGL no meio.

## O que aproveitamos de outros projetos

| De quem | O quê |
| --- | --- |
| Openlive | Codificador com atraso mínimo, relógio dos quadros, captura separada do codificador |
| Backseat | Uma codificação por qualidade em uso, cada pessoa numa delas |
| OBS | Codificar na placa, e uma ordem de reserva até o processador |
| Moonlight | Quadros completos só a pedido, sem intervalo fixo |

## Etapa 1, 27/12/2026

PC de desenvolvimento: 16 núcleos lógicos, 32 GB, RX 9060 XT, Linux.

| Situação | Memória | Processador |
| --- | --- | --- |
| Ghostseat parado na sala | 275 MB | 0,02% |
| Ghostseat assistindo 1 transmissão em 720p60 | 228 MB | 1,1% |
| Ghostseat assistindo 2 | 249 MB | 2,0% |
| Ghostseat assistindo 2 e enviando o vídeo de teste para 2 | 274 MB | 2,5% |
| Discord aberto, em repouso | 818 MB | 0,2% |

**O que estes números ainda não dizem.** O Ghostseat foi medido sem janela na tela, e com o vídeo
decodificado no processador. O vídeo de teste já vem codificado, então não há custo de captura nem
de codificação. A comparação completa, com jogo, OBS e a janela aberta, entra na etapa 2.
