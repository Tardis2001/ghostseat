# Ghostseat

Transmissão de tela direta entre amigos: o vídeo sai do seu PC e vai direto para o PC de quem
assiste, sem passar por um servidor de vídeo.

**Este é um projeto pessoal, para uso entre amigos.** Funciona no Windows 10 e 11 e no Linux com
Wayland. O que já foi medido e testado está em [docs/verificacoes.md](docs/verificacoes.md).

## Baixar

- **Windows:** [Ghostseat-Setup.exe](https://github.com/wycktor-dev/ghostseat/releases/latest/download/Ghostseat-Setup.exe).
  O Windows avisa que o programa é desconhecido, porque o instalador não tem assinatura paga. Clique
  em *Mais informações* e em *Executar assim mesmo*.
- **Linux:** [Ghostseat-Linux.AppImage](https://github.com/wycktor-dev/ghostseat/releases/latest/download/Ghostseat-Linux.AppImage).
  Permita a execução nas propriedades do arquivo e abra. É preciso ter o PipeWire, que já vem nos
  sistemas atuais.
- **Só assistir:** abra o link da sala no navegador, também no celular.

## O que faz

- Cria uma sala com um link e um código de 6 letras e números, fácil de ditar. A senha é opcional, e
  ninguém cria conta.
- Vira uma janelinha por cima das outras, no canto superior direito do Discord.
- Transmite uma **janela**, só com o som dela, ou a **tela inteira**, com o som do PC menos o Discord.
- Duas ou mais pessoas transmitem ao mesmo tempo e se assistem.
- Câmera, com uma prévia só para você antes de ligar. O microfone nunca é usado: a voz fica no Discord.
- Diminui a qualidade sozinho se a internet ou o computador apertarem, e volta quando há folga.

O aplicativo do Discord nunca entra no som. Se ele estiver aberto numa aba do navegador, feche a aba:
não dá para separar o som dela.

## Como abrir durante o desenvolvimento

É preciso ter o [Node.js](https://nodejs.org) 20 ou mais novo.

```sh
npm start        # ponto de encontro em http://localhost:7800
npm test         # testes do ponto de encontro
```

Para o aplicativo, é preciso também o [Go](https://go.dev) 1.26 ou mais novo e as bibliotecas de
desenvolvimento do [GStreamer](https://gstreamer.freedesktop.org) (no Fedora: `gstreamer1-devel` e
`gstreamer1-plugins-base-devel`):

```sh
cd motor && go build -o bin/ghostseat-motor ./cmd/motor
cd ../app && npm install && npm start
```

O aplicativo usa o ponto de encontro do seu próprio PC. Para usar outro, defina
`GHOSTSEAT_SERVIDOR=https://endereco`.

Os testes de tela abrem dois aplicativos e um navegador, sem janela e sem som:

```sh
cd testes && npm install
node ponta-a-ponta.mjs    # criar, entrar, transmitir, assistir, servidor caindo e voltando
node cliques.mjs          # cliques em qualquer ponto, segurando e em sequência
node camera.mjs           # câmera, com prévia e confirmação
node configuracoes.mjs    # limites e redução automática
node sala.mjs             # quadros, ordem, troca de fonte, sons e fechar pelo sistema
node esconder.mjs         # a imagem volta inteira depois de escondida
node janelinha.mjs        # a janelinha por cima do Discord (no Linux, num KDE à parte e invisível)
node queda.mjs            # o aplicativo morre no meio da transmissão
node sem-som.mjs          # o aviso quando o som não pode começar (só no Linux)
node sincronia.mjs        # o atraso do som e da imagem, com um clarão e um bipe (só no Linux)
node chamada.mjs          # um navegador em chamada fica de fora (só no Linux)
```

## Como gerar os instaladores

O GitHub gera os dois quando uma versão é marcada:

```sh
git tag v0.1.0 && git push origin v0.1.0
```

Cada instalador leva o motor e as peças do GStreamer que ele usa. Antes de publicar, os dois são
instalados numa máquina limpa e passam pelos testes de tela.

O endereço do ponto de encontro que vai dentro do aplicativo fica no segredo `GHOSTSEAT_SERVIDOR`
do repositório. Para gerar no seu PC, crie `app/servidor.json` com `{ "url": "https://endereco" }`,
copie o motor para `motor/pacote/`, rode `node scripts/juntar-gstreamer.mjs /usr/lib64 motor/pacote` e
depois `npm run instalador` dentro de `app/`.

## Como ver o uso

`/painel` mostra ao dono quantas salas estão abertas e quantas pessoas há nelas, e mais nada. Crie a chave
com `node scripts/painel.mjs https://endereco` e defina no servidor o `GHOSTSEAT_PAINEL` que ele mostrar.
Sem isso, a página fica desligada.

## Como publicar o ponto de encontro

O ponto de encontro é um programa Node.js pequeno, sem dependências e sem banco de dados. Serve
qualquer hospedagem que rode Node.js 20 ou mais novo, uma VPS ou o seu próprio PC.

- Comando de início: `npm start` (ou o arquivo `server/index.mjs`).
- As opções estão em [.env.example](.env.example). Nenhuma é obrigatória.
- Recomendado: `GHOSTSEAT_DADOS=~/.ghostseat`. Assim as salas abertas sobrevivem a uma atualização
  do servidor.

## Licença e créditos

[AGPL-3.0](LICENSE). O motor de transmissão usa partes do helper do
[Openlive](https://github.com/henriquefps/openlive) (AGPL-3.0). Veja [CREDITOS.md](CREDITOS.md).
