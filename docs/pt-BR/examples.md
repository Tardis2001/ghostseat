# Exemplos

[English](../examples.md) · [Como usar o app](using.md) · [Hospedar um servidor](hosting.md) · [Problemas comuns](troubleshooting.md)

## Hospedar para 5 amigos no meu PC, por uma noite

Você não precisa de nada além do seu PC. O endereço dura até você fechar o servidor.

**Você, uns 15 minutos antes:**

1. Instale e abra o [Ghostseat Server](hosting.md#seu-pc).
2. Em **Acesso pela internet**, escolha **Endereço temporário** e aceite o download.
3. Clique em **Adicionar grupo**. Nome: `Amigos`. Palavra-chave: algo fácil de falar, como `maçã verde`. Limite: 6, que são você e os cinco.
4. Ligue **Exigir palavra-chave** e confirme.
5. Quando aparecer **Endereço acessível pela internet**, copie o endereço.
6. No Ghostseat, na tela inicial, clique em **Alterar** ao lado de **Servidor**, cole o endereço e digite a palavra-chave.
7. Clique em **Criar sala** e depois em **Copiar link**.

**Mande no grupo:** "Abram este link e usem a palavra-chave *maçã verde*", com o link.

**Cada amigo:**

- Para assistir, abre o link no navegador e digita o nome e a palavra-chave.
- Para transmitir também, instala o app, clica em **Entrar em uma sala** e cola o link.

A mesma pessoa no app e no navegador ocupa dois lugares do grupo. Se alguns forem usar os dois, aumente o limite.

**Quando acabar,** feche na bandeja com **Encerrar servidor**. Na próxima vez o endereço é outro, mas o grupo e a palavra-chave
continuam lá.

## Um servidor para o grupo, sempre no ar

Para um grupo que joga toda semana, em uma [VPS](hosting.md#vps) com domínio.

1. Crie no seu domínio um registro do tipo A, como `ghostseat.exemplo.com`, com o IP da VPS.
2. Na VPS, rode os [comandos com Docker](hosting.md#vps), com esse nome.
3. Abra o link que o último comando mostra, com o seu domínio, e crie a senha do painel.
4. Adicione um grupo para cada turma, cada um com a sua palavra-chave.
5. Ligue **Exigir palavra-chave**.
6. Mande para cada turma o endereço e a palavra-chave dela. Cada um troca o servidor no app uma vez, e nunca mais.
7. Clique em **Baixar cópia** e guarde o arquivo. Com ele e a senha dele, um servidor novo recupera tudo.

## Transmitir um jogo para 3 amigos sem prejudicar o jogo

Upload de 50 Mbps, um jogo que usa muito a placa de vídeo.

1. Limite os quadros do jogo um pouco abaixo do que ele alcança. Isso deixa espaço para a placa transmitir.
2. **Transmitir**, **Janela**, escolha o jogo. Só o som do jogo vai.
3. 720p, 60 FPS, **Médio**: 11 Mbps para cada um dos 3, 33 no total. Cabe em 50 com folga.
4. Clique em **Janela flutuante** para ver seus amigos por cima do jogo.

O **Alto** usaria 60 Mbps e não caberia. Se um amigo estiver nos dados móveis, ele escolhe 480p 30 na engrenagem do vídeo: só a
imagem dele muda, e o seu upload diminui.

## Mostrar meu computador para ajudar alguém

1. Crie uma sala e envie o link. A outra pessoa abre no navegador, sem instalar nada.
2. **Transmitir**, **Tela inteira**.
3. Escolha 1080p 30: o texto fica nítido, e 30 quadros bastam para isso.

Tudo que está na tela aparece, inclusive notificações. O código da sala é coberto sozinho.

## Assistir no celular

1. Abra o link da sala no navegador do celular.
2. Digite seu nome, e a palavra-chave se ela for pedida.
3. Se não houver som, toque em **Ativar som**: o navegador só permite depois de um toque.
4. Nos dados móveis, escolha 480p 30 na engrenagem. No nível médio ele usa 3,5 Mbps, cerca de 1,6 GB por hora.
