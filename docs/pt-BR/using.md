# Como usar o Ghostseat

[English](../using.md) · [Hospedar um servidor](hosting.md) · [Exemplos](examples.md) · [Problemas comuns](troubleshooting.md)

O app está em português e em inglês. Ele começa em português em um sistema em português, e em inglês nos outros. O botão com
o globo, na tela inicial, troca o idioma, e **Idioma**, nas configurações, também, fora de uma sala.

## Instalar

| Onde | Como |
| --- | --- |
| Windows 10 e 11 | [Ghostseat-Setup.exe](https://github.com/wycktor-dev/ghostseat/releases/latest/download/Ghostseat-Setup.exe). O Windows avisa sobre um editor desconhecido: *Mais informações*, depois *Executar assim mesmo* |
| Linux, com Flatpak | `flatpak install --user https://wycktor-dev.github.io/ghostseat/ghostseat.flatpakref` |
| Linux, sem Flatpak | [Ghostseat-Linux.AppImage](https://github.com/wycktor-dev/ghostseat/releases/latest/download/Ghostseat-Linux.AppImage). Permita a execução do arquivo e abra |
| Celular, ou um computador sem o app | Nada para instalar: abra o link da sala no navegador. Ele assiste e liga a câmera, mas não transmite |

O app se atualiza sozinho, nunca com você em uma sala.

## O servidor

Toda sala é criada em um servidor, que só apresenta uma pessoa à outra. A tela inicial mostra qual o app usa, em **Servidor**.

O app vem com o servidor deste projeto, que é **fechado para os amigos do autor** e pede uma palavra-chave. Se ninguém te
passou uma, [hospede o seu](hosting.md) ou use o de um amigo: clique em **Alterar**, cole o endereço e clique em **Usar servidor**.
**Usar o padrão** volta para o que veio com o app.

A palavra-chave é digitada uma vez. Ela é pedida de novo depois de 7 dias sem usar o app.

## Criar uma sala e convidar

1. Digite seu nome e clique em **Criar sala**. **Adicionar senha** é opcional.
2. Envie o código de 6 caracteres ou o link. A barra de baixo tem **Copiar link**.

- O **link** serve para todo mundo: ele leva ao servidor certo, no app e no navegador.
- O **código** é mais fácil de ditar, mas só funciona em um app ou página que usa o mesmo servidor.
- O servidor pode pedir a palavra-chave dele até para quem vem pelo link.

A sala existe enquanto houver alguém nela. Quem criou pode remover pessoas.

## Entrar em uma sala

- **Pelo código ou pelo link, no app:** **Entrar em uma sala**.
- **Pelo link, no navegador:** abra, digite seu nome e clique em **Entrar**.

## Transmitir

1. Clique em **Transmitir**.
2. Escolha o que vai aparecer:
   - **Janela:** um jogo ou programa, só com o som dele.
   - **Tela inteira:** tudo, com o som do computador.
3. Escolha a resolução, os quadros por segundo e a taxa de bits, e clique em **Transmitir**.

No Linux, o sistema pode perguntar de novo qual janela ou tela compartilhar. É a janela de permissão dele.

- **O app do Discord nunca vai no som.** O Discord aberto em uma aba do navegador vai, porque não dá para separar do resto do navegador.
- **Trocar janela ou tela** muda a fonte sem derrubar os espectadores.
- Uma janela minimizada aparece preta para os espectadores.
- Várias pessoas podem transmitir ao mesmo tempo.

### Taxa de bits e upload

O vídeo vai direto do seu computador para **cada** espectador, então o seu upload é a taxa vezes o número de espectadores.

| Mbps por espectador | **Baixo** | **Médio** | **Alto** |
| --- | --- | --- | --- |
| 480p 30 | 2 | 3,5 | 6,5 |
| 480p 60 | 3 | 5,5 | 10 |
| 720p 30 | 4 | 7 | 13 |
| 720p 60 | 6 | 11 | 20 |
| 1080p 30 | 9 | 16 | 30 |
| 1080p 60 | 12 | 22 | 40 |

**Automático**, o padrão, começa no meio e anda entre os três conforme a conexão. Os outros níveis são fixos. **Personalizar
taxa de bits** define um número seu, só para aquela qualidade.

Por exemplo, 1080p 60 no **Médio** para 4 espectadores usa 88 Mbps de upload. Com menos do que isso, escolha um nível ou uma
qualidade menor.

## Assistir

- As transmissões já começam abertas. Clique em um quadro para ampliar, e de novo para voltar.
- A **engrenagem no vídeo** escolhe a resolução e os quadros por segundo, só para você e só naquela transmissão. **Resolução ao assistir**, nas configurações, é o padrão para todas.
- **Parar de assistir** libera o seu download e o upload de quem transmite.
- **Tela cheia** e **Janela flutuante** ficam embaixo, à direita. A janela flutuante, só no app, fica por cima do jogo, ao lado do Discord.
- Se a sua conexão não acompanhar, aparece um aviso e nada muda sozinho: escolha uma qualidade menor na engrenagem.

## Configurações

**Configurações** tem três grupos.

- **Ao transmitir:** o nível da taxa de bits, um limite para o upload inteiro e quanto do computador o app pode usar. O app nunca baixa nada sozinho: ele avisa, com um botão para reduzir a qualidade.
- **Ao assistir:** a qualidade padrão das transmissões que você assiste.
- **Geral:** aceleração de hardware, sons e idioma.

**Personalizado** começa com os valores do nível que estava antes e vale até você escolher outro nível.

## Privacidade

- O vídeo e o som são cifrados e vão direto de uma pessoa para a outra. O servidor nunca os vê.
- Pelo mesmo motivo, **as pessoas em uma sala podem ver o endereço IP umas das outras**.
- Quem administra o servidor vê os nomes e os endereços IP de quem usa.
- Nada é gravado, e o microfone nunca é pedido.
