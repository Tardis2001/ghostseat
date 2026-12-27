# O que aprendemos com outros projetos

## Openlive, pasta `helper` (AGPL-3.0)

Lido na versão de 24/12/2026.

| Parte | O que faz | O que fazemos com ela |
| --- | --- | --- |
| `internal/portal` | Abre a janela do sistema que escolhe a tela ou o programa | Aproveitar |
| `internal/compositor` | Descobre no KDE qual janela foi escolhida, e de que programa | Aproveitar. No Flatpak falha: o script fica numa pasta que o KDE não enxerga |
| `internal/audio` | Liga à captura só o som de um programa e dos filhos dele | Aproveitar, e criar o modo "todos menos os excluídos" |
| `internal/media` | Captura, escala e codifica pela placa. Uma imagem entra no codificador sem passar pelo processador | Aproveitar |
| `internal/rtc` | Envia para um servidor (SFU) uma vez só | Reescrever: aqui é uma conexão por pessoa, com o mesmo vídeo já codificado |

Detalhes que custaram caro a eles e que mantemos:

- Os quadros precisam seguir o relógio real. Se não, quem assiste acumula segundos de atraso.
- Pedidos de quadro-chave são agrupados: vários pedidos juntos viram um quadro só.
- Na AMD e na Intel, cada mudança de qualidade gera um quadro-chave. Por isso elas são espaçadas.
- Uma janela que muda de tamanho reinicia só a captura, não o codificador.
- Sem som no programa, o motor envia silêncio, para o som não precisar ser renegociado.

## Backseat (MIT)

Lido na versão de 23/12/2026.

**Som do Windows sem o Discord.** O Windows captura um programa com os filhos dele, ou tudo menos
um. Como precisamos tirar pelo menos dois, a saída é capturar cada programa e misturar. A cada
2 segundos a lista é refeita. Aprendizados: a mistura precisa de um silêncio constante para não
parar, o relógio não pode vir da captura de um programa que vai fechar, e uma captura pode ficar
muda sem avisar, então é preciso comparar com o medidor do Windows e reiniciá-la.

**Programas que tocam de novo o que ouvem.** SteelSeries Sonar, Voicemeeter, GoXLR, Wave Link,
Nahimic, Sonic Studio e FxSound devolveriam as vozes do Discord. Ficam sempre de fora. No Linux,
o equivalente é o EasyEffects e qualquer saída virtual.

**Um lado com CGNAT.** Se só um lado troca de porta a cada destino, dá para abrir passagem: esse
lado abre muitas portas de uma vez, e o outro tenta portas ao acaso até acertar uma. Leva menos de
um segundo. Com os dois lados assim, não funciona. O nosso motor pode fazer isso quando a conexão
normal falhar. Quem assiste pelo navegador não pode, porque a página não abre portas.

**Internet lenta de uma pessoa.** Cada qualidade em uso é codificada uma vez, e cada pessoa recebe
uma delas. Quem está lento desce de qualidade sem atrapalhar os outros.

**O que não vamos fazer:** conversa por texto, voz, amigos, perfil e atualização de jogo na tela.
