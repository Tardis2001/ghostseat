# Desempenho

Somando todos os processos de cada aplicativo. A memória é a PSS (o que é dividido entre processos
conta uma vez). O processador é a parte usada do computador inteiro.

Como repetir: `node testes/medir-etapa.mjs` (o nosso) e `node scripts/medir.mjs <nome>` (outro).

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
