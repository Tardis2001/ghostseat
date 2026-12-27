# Verificações

O que foi testado, o resultado e a decisão. Detalhes com endereços ficam fora do repositório.

## O que não foi testado de verdade na 0.3

Os testes automáticos passam no Windows e no Linux, com os instaladores publicados. Faltou o uso real:

- **Windows 10 ou 11 com placa NVIDIA, AMD ou Intel.** O instalador, a captura e o som só rodaram numa
  máquina do GitHub, sem placa de vídeo.
- **Discord de verdade em chamada no Windows.** O teste usou um programa de som chamado `Discord.exe`.
- **Uma câmera de verdade no Windows.** No Linux, ela funcionou.
- **Um jogo** e quantos quadros ele perde, em qualquer sistema.
- **Um PC fraco** (i3, 8 GB, vídeo integrado).
- **Quatro pessoas por 30 minutos** e **uma hora seguida**. O maior teste foi de 20 minutos, com três.
- **Uma casa com CGNAT** dos dois lados. Duas casas comuns e um celular no 4G conectaram direto.
- **O atraso exato** entre as duas telas, e a comparação com OBS e Backseat.
- **No Linux:** fechar e abrir o Discord no meio (o dono preferiu não testar), o item de menu do AppImage e
  esconder a janela do Ghostseat da própria captura.

## Primeiro teste ao vivo com a 0.3.1, 27/12/2026

O dono usou o aplicativo no Linux, com participantes de teste no mesmo PC. Não prova rede.

- **Passou:** escolher a tela e a janela no KDE, 720p a 60 quadros sem travar, câmera de verdade junto com a
  tela, o som do navegador chegando e o de outro programa ficando de fora no modo janela.
- **Imagem em blocos.** Quem escondia um vídeo e mostrava de novo, com mais alguém vendo a mesma versão,
  recebia quadros que dependiam de outros não enviados. Corrigido, e `testes/esconder.mjs` reproduz.
- **Atraso que não passava.** Depois de um engasgo do PC, o motor mandava de uma vez o som parado. Quem
  assiste entendia como rede ruim e segurava som e imagem. Medido com `testes/sincronia.mjs`:

| | Imagem | Som |
| --- | --- | --- |
| Normal | 52 ms | 90 ms |
| Depois de três engasgos de 0,7 s, antes | 588 ms | 769 ms |
| Depois de três engasgos de 0,7 s, agora | 152 ms | 161 ms |

  Antes, o som levava 20 segundos para voltar ao normal e a imagem, 50. Os números são de captura de som até
  o navegador, no mesmo PC, e não contam a captura da tela pelo KDE nem o monitor.
- **Qualidade que demorava a voltar.** A conta de banda do WebRTC cai na hora e sobe devagar. Numa
  simulação dela, a imagem levava 41 segundos para voltar a 80% depois de um soluço, e agora leva 2,5. Numa
  rede lenta de verdade, o número de excessos não mudou. Falta ver isso numa internet real.
- **Trocar de fonte** leva 50 ms no motor, na mesma conexão. A janela de escolha do KDE no meio da
  transmissão ainda não foi usada por uma pessoa.

## Janelinha e código curto, 27/12/2026

- **Janelinha no KDE.** Testada num KWin de verdade, à parte e sem tela, com uma janela vazia chamada
  "discord": abre no canto certo, fica por cima, muda de tamanho, volta ao lugar de antes e lembra onde a
  pessoa a deixou. Em outros ambientes Wayland, um programa não pode se mover nem ficar por cima: a janela só
  encolhe, e um aviso diz como fixar pelo menu da barra dela.
- **Janelinha no Windows.** O mesmo teste passou numa máquina do GitHub, com um programa vazio chamado
  `Discord.exe`. Lá ela mantém a barra de título, que serve para arrastar e mudar o tamanho.
- **É a mesma janela do aplicativo**, menor. Por isso, onde ele já ficava de fora da própria transmissão, a
  janelinha também fica.
- **Código curto.** São 28 caracteres possíveis em 6 lugares: 480 milhões de códigos. Errar tem limite de 8 por
  minuto e 40 por hora por pessoa, e de 60 por minuto no servidor todo. Com 40 salas abertas e alguém
  insistindo o dia inteiro no limite, a chance de acertar alguma é menor que 1%. O link não é afetado.

## Hospedagem (plano de site com Node.js), 27/12/2026

Medido no servidor real com `scripts/sondar.mjs`.

| O que | Resultado |
| --- | --- |
| Versões do Node | 18, 20, 22 e 24. Usamos a 24. |
| HTTPS | Automático no endereço novo. |
| Publicar | Cada envio para o GitHub publica sozinho, em cerca de 20 segundos. |
| Processos | Um só. Vinte consultas seguidas e trinta juntas caíram no mesmo. A memória serve. |
| Resposta | Perto de 200 ms por consulta. 400 consultas com 8 em paralelo: nenhuma falhou. |
| Tempo máximo de uma consulta | **55 segundos**, e não os 120 da documentação. Depois disso, erro 504. |
| Consultas ao mesmo tempo | **Só 10.** As outras esperam na fila. Com 80 esperas de 8 segundos, 12 deram erro. |
| WebSocket | Funciona, apesar de a documentação dizer que não. Abre em 0,65 s. Ficou 25 minutos aberto, com as 300 mensagens entregues, até o teste encerrar. |
| WebSockets ao mesmo tempo | 17 abertos, com a página respondendo normalmente. Não contam no limite de 10. |
| Endereço de quem pede | O último item de `x-forwarded-for` é confiável. Os primeiros a pessoa pode inventar. |

**Decisão.** Consultas curtas são a base. Segurar uma consulta até haver novidade foi descartado:
dez pessoas esperando travariam o site inteiro. O WebSocket entra só como campainha: avisa que há
novidade, e a consulta busca. Se a hospedagem fechar essa porta um dia, o aplicativo continua
funcionando, com até 2 segundos a mais para conectar.

| Situação | Intervalo entre consultas |
| --- | --- |
| Com a campainha | 10 s, e na hora quando ela toca |
| Sem a campainha, alguém conectando | 0,5 s |
| Sem a campainha, tudo parado | 2 s |

**Reinício do processo.** Testado no PC, derrubando o servidor à força no meio de duas transmissões:
os vídeos não pararam, a sala se refez com a mesma senha e os mesmos lugares, e uma pessoa nova
entrou nela em 4,5 segundos.

**Atualização na hospedagem real, com uma sala aberta.** O processo novo assumiu em 14 segundos, sem
nenhuma consulta com erro. A sala, a senha, a dona e o lugar dela continuaram iguais.

**Teste completo pela hospedagem real.** Dois aplicativos e um navegador, na mesma sala: cada vídeo
levou 2 segundos entre o pedido e a imagem conectada.

## Tipo de rede e servidores STUN, 27/12/2026

- O STUN do Google e o da Cloudflare responderam sempre. São os dois padrões. Twilio, Nextcloud e
  Sipgate também responderam, e os dois últimos são mais lentos (acima de 300 ms).
- Os tempos foram medidos com uma VPN ligada, com saída fora do Brasil. **Falta repetir sem VPN.**
- **Uma VPN comum deixa a rede "restrita"** (uma porta para cada destino) e desliga o IPv6. É o pior
  caso para conexão direta. Quem for transmitir deve desligar a VPN ou deixar o Ghostseat fora dela.

## Captura e som no Linux, 27/12/2026

Nobara, KDE Plasma 6.8, RX 9060 XT, Mesa 26.3, GStreamer 1.28.

- **Codificação na placa (VA-API):** 720p60 e 1080p60 a 60 fps com imagem de teste. A primeira imagem
  sai em menos de 0,1 s, e um quadro completo pedido por quem entra sai em 17 ms.
- **Cores trocadas.** Uma imagem RGBA entregue ao `vapostproc` sai com os canais fora de ordem nesta
  placa (o verde vira magenta). BGRA, RGBx e NV12 saem certos. Entregamos NV12, convertido pela
  própria placa, e o teste de ponta a ponta confere as sete cores.
- **Direto na placa.** Pedir a imagem por DMA-BUF entre o OpenGL e o codificador não funcionou aqui.
  Cada quadro passa uma vez pela memória, cerca de 2 ms de processador. Dá para melhorar depois.
- **Som do Discord.** Com uma chamada de verdade em andamento, o Discord ficou de fora. Um tocador
  comum entrou em 0,1 s, e o mesmo tocador com o nome do Discord ficou de fora. O navegador que estava
  com o microfone em uso também ficou, e a pessoa pode incluí-lo se quiser.
- **EasyEffects** está em uso neste PC. Pegamos o som de cada programa antes dele, então as vozes
  tratadas por ele não entram.
- **Teste real, com a tela inteira e um amigo em outra casa, em chamada no Discord:** ele viu a tela,
  ouviu o vídeo que tocava no navegador e não ouviu a própria voz voltar.
- **Não testado em uso real, por escolha do dono:** transmitir só uma janela, e fechar e abrir o
  Discord no meio. O que cobre isso hoje: as regras têm testes automáticos, e um tocador com o nome do
  Discord, aberto e fechado no meio de uma captura de verdade, ficou de fora o tempo todo.
- **Falta medir:** um jogo de verdade.

## Windows, 27/12/2026

Medido em máquinas do GitHub com Windows Server 2025, sem placa de vídeo e com uma placa de som
virtual. **Nenhum teste foi num Windows 10 ou 11 com placa NVIDIA, AMD ou Intel.**

- **Som por programa.** Capturado direto do Windows (WASAPI, um programa por vez com os filhos dele) e
  misturado por nós. Com dois programas tocando tons diferentes, um deles chamado `Discord.exe`: o da
  música chegou a -12 dB e o do Discord a -124 dB, que é silêncio. No modo janela, só o som dela.
- **Discord como filho de outro programa.** Um programa que já estava tocando abriu um `DiscordPTB.exe`
  no meio: o programa inteiro foi calado antes de o Discord ser ouvido, porque o Windows entrega os
  filhos junto.
- **Uma pasta aberta** (explorer) não tem som próprio: quase todo programa é filho dela.
- **Captura.** A tela e uma janela do Bloco de Notas chegaram codificadas a 30 quadros, pelo
  processador. A troca de qualidade no meio levou 25 ms.
- **Codificadores.** A ordem é NVIDIA, AMD, Intel, o genérico do Windows (só quando roda na placa) e o
  processador. Os três primeiros não puderam ser testados: se um recusar abrir, o motor passa ao próximo.
- **Armadilha do compilador.** O pacote do GStreamer traz bibliotecas antigas do MinGW. Misturadas com as
  do compilador, o programa nem abre ("pseudo relocation out of range").

## Qualidade que se adapta, 27/12/2026

- **Duas versões.** A escolhida pela pessoa e uma leve, de 480p a 30 quadros e 1,2 Mbps. A leve só é
  codificada quando alguém precisa: internet lenta, quadro em miniatura ou a opção de assistir leve.
- **Trocar a qualidade** no meio da transmissão leva cerca de 50 ms, na mesma conexão.
- **Com o limite de processador apertado de propósito**, a transmissão foi de 1080p para 720p sem parar.
- **Taxa das placas AMD no Linux.** O codificador entregava 20% a mais do que o pedido. Corrigido: 8 Mbps
  pedidos, 7,96 medidos.

## Motor, 27/12/2026

- Go com pion, compilado sem GStreamer nesta etapa. Linux e Windows saem do mesmo código.
- Dois aplicativos e um navegador no mesmo PC: conexão em 0,5 s, 60 fps, cerca de 4 Mbps.
- O mesmo teste passa no Windows Server 2025 e no Ubuntu, nas máquinas do GitHub.
- Os arquivos publicados foram baixados sem login. O do Linux passou no teste completo.

## Teste com pessoas em redes diferentes

Vídeo de teste em 720p60, cerca de 4 Mbps, sala pela hospedagem real.

| Data | Quem transmite | Quem assiste | Conectou | Tempo | Quadros | Ida e volta | Perda |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 27/12/2026 | Aplicativo no Linux, rede comum | Chrome no Windows, outra casa | Sim, direto por IPv4 | 0,5 a 0,7 s | 59 fps | 22 ms | 0% |
| 27/12/2026 | Aplicativo no Windows, outra casa, sem IPv6 | Aplicativo no Linux, rede comum | Sim, direto por IPv4 | 0,4 a 0,6 s | 59 fps | 18 a 23 ms | 0% |
| 27/12/2026 | Aplicativo no Linux, rede comum | Aplicativo no Windows, outra casa | Sim, direto por IPv4 | 0,4 a 1,6 s | 59 fps | 19 a 27 ms | 0% |
| 27/12/2026 | Aplicativo no Linux, rede comum | Navegador do celular no 4G, Wi-Fi desligado | Sim | não anotado | não anotado | não anotado | não anotado |

As duas linhas com o aplicativo no Windows foram ao mesmo tempo: os dois transmitindo, cada um para duas janelas, e se
assistindo. A espera antes de mostrar a imagem ficou em 12 ms no Linux e 46 ms no Windows.

Falta: alguém com internet de casa atrás de CGNAT, e os números do 4G.

**Erro achado neste teste:** o campo do link recusava todas as teclas. Os testes preenchiam o campo
por programa e não perceberam. Corrigido na 0.1.1, e agora eles digitam e colam pelo teclado.
