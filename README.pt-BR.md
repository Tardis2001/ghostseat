<div align="center">

<img src="brand/cover.jpg" alt="Ghostseat" width="640">

<h3>Transmita sua tela para os amigos, direto de um PC para os outros</h3>

<p>Sem servidor de mídia, sem conta, sem gravação. Feito para ficar ao lado de uma chamada do Discord.</p>

<p>
<a href="https://github.com/wycktor-dev/ghostseat/releases/latest"><img src="https://img.shields.io/github/v/release/wycktor-dev/ghostseat?include_prereleases&label=vers%C3%A3o&color=6a57ee" alt="Versão"></a>
<a href="https://github.com/wycktor-dev/ghostseat/actions/workflows/tests.yml"><img src="https://img.shields.io/github/actions/workflow/status/wycktor-dev/ghostseat/tests.yml?branch=main&label=testes" alt="Testes"></a>
<img src="https://img.shields.io/badge/Windows%20%7C%20Linux%20%7C%20navegador-1b1f2a" alt="Windows, Linux e navegador">
<a href="LICENSE"><img src="https://img.shields.io/badge/licen%C3%A7a-AGPL--3.0-1b1f2a" alt="Licença AGPL-3.0"></a>
</p>

<p>
<a href="#instalação">Instalação</a> · <a href="#o-que-faz">O que faz</a> · <a href="#hospede-seu-próprio-servidor">Hospede seu servidor</a> · <a href="https://github.com/wycktor-dev/ghostseat/releases">Versões</a> · <a href="https://github.com/wycktor-dev/ghostseat/issues">Relatar um problema</a>
</p>

<p>
<a href="https://buymeacoffee.com/wycktor"><img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-ffdd00?style=for-the-badge&logo=buymeacoffee&logoColor=black" alt="Buy Me a Coffee"></a>
<a href="https://livepix.gg/wycktor"><img src="https://img.shields.io/badge/Apoie%20com%20Pix-00d4b0?style=for-the-badge&logo=pix&logoColor=white" alt="Apoie com Pix"></a>
</p>

<p><a href="README.md">English</a> · <b>Português</b></p>

</div>

---

Compartilhamento de tela ponto a ponto para um pequeno grupo de amigos. Abra uma sala, envie um código de 6 caracteres e todos
podem transmitir e assistir ao mesmo tempo. O vídeo vai direto de um PC para os outros: sem servidor de mídia, sem conta,
sem gravação.

Ele foi feito para ficar ao lado de uma chamada do Discord. A voz continua no Discord, e o Ghostseat tira o app do Discord
do som que captura, para ninguém ouvir a própria voz de volta.

> **Beta.** Um projeto pessoal, usado por amigos. A interface está em português do Brasil.
> O que foi e o que não foi testado de verdade está em [docs/testing.md](docs/testing.md).

## Instalação

**Linux** (Wayland e PipeWire):

```sh
flatpak install --user https://wycktor-dev.github.io/ghostseat/ghostseat.flatpakref
```

Sem Flatpak, use o [AppImage](https://github.com/wycktor-dev/ghostseat/releases/latest/download/Ghostseat-Linux.AppImage).

**Windows 10 e 11:** [Ghostseat-Setup.exe](https://github.com/wycktor-dev/ghostseat/releases/latest/download/Ghostseat-Setup.exe).
O instalador não tem assinatura paga, então o Windows avisa sobre um editor desconhecido: *Mais informações*, depois *Executar assim mesmo*.

**Só assistir:** abra o link da sala em qualquer navegador moderno, inclusive no celular.

Todos se atualizam sozinhos, exceto o navegador, que é sempre a versão mais recente.

## O que faz

- Salas com um link, um código curto e uma senha opcional.
- Transmite uma **janela** com apenas o próprio som, ou a **tela inteira** com o som do computador, sem o app do Discord.
- Várias pessoas transmitem ao mesmo tempo. Cada espectador escolhe o que assistir, transmissão por transmissão.
- Câmera com uma prévia privada. O microfone nunca é solicitado.
- Uma janela flutuante sempre no topo, que abre no canto da janela do Discord.
- Codifica na placa de vídeo (VA-API, NVENC, AMF, QSV), com alternativa em software. Quando o computador ou a
  conexão não dão conta, o app avisa e deixa a escolha com a pessoa.

## Como funciona

| Parte | Pasta | O que é |
| --- | --- | --- |
| Servidor de sinalização | `server/` | Node.js puro, sem dependências e sem banco de dados. Cria salas, confere senhas, repassa os dados de conexão e serve a página. **Nenhum vídeo passa por ele.** |
| Interface | `web/` | Uma interface só, em JavaScript puro, usada pelo navegador e pelo app. |
| App | `app/` | Electron. Mostra a interface, roda o engine e se atualiza sozinho. |
| App do servidor | `host/` | Electron. O servidor de sinalização e o painel dele em uma janela, para quem quer hospedar um. |
| Engine | `engine/` | Go, com [pion](https://github.com/pion/webrtc) e GStreamer, e partes do auxiliar do [Openlive](https://github.com/henriquefps/openlive). Captura, codifica uma vez por qualidade e envia uma cópia para cada espectador. |

```mermaid
sequenceDiagram
    participant V as Espectador
    participant S as Servidor de sinalização
    participant B as Transmissor (engine)
    V->>S: assistir: oferta SDP + candidatos ICE
    S->>B: repassada na próxima consulta, anunciada por um "sino" WebSocket
    B->>S: resposta SDP + candidatos ICE
    S->>V: repassada
    V-->>B: testes ICE pela LAN, IPv6 e IPv4 (STUN)
    B->>V: H.264 + Opus sobre SRTP, direto
```

**O que é um servidor de sinalização?** Dois PCs que nunca se viram não conseguem se encontrar. O WebRTC precisa de um
lugar em comum para trocar, antes, alguns kilobytes de dados de conexão. Esse lugar é o servidor de sinalização. Depois
que os PCs se conectam, ele só mantém a lista de quem está na sala.

### Conexão

- A topologia é em malha. A conexão existe só enquanto alguém assiste àquela transmissão, então fechar ou ocultar um quadro libera o envio.
- O espectador faz a oferta, o que economiza uma ida e volta.
- Não há relé (TURN) por padrão. Se os dois lados estiverem atrás de NAT simétrico ou CGNAT sem IPv6, a conexão falha e o app avisa. Um servidor TURN pode ser configurado no servidor de sinalização.

### Protocolo de sinalização

JSON sobre HTTPS, todas as chamadas são `POST` em `/api/`:

| Chamada | O que faz |
| --- | --- |
| `rooms` | Cria uma sala e devolve o token de lugar, o link e o código curto |
| `access`, `access/enter` | Diz se este dispositivo precisa de uma palavra-chave, e aceita a palavra-chave de um grupo |
| `look` | Diz se uma sala existe e se tem senha |
| `join` | Entra em uma sala e devolve um token de lugar |
| `sync` | A única chamada que se repete. Envia o estado e as mensagens de saída, devolve a lista de membros quando ela mudou e as novas mensagens |
| `leave`, `remove` | Sai, ou tira alguém (só quem criou a sala pode) |
| `admin/*` | O painel do dono, protegido por cookie de sessão |

`GET /api/wake` é um WebSocket que não carrega dados. Ele só toca quando há novidade, então o `sync` roda a cada 10 s
em vez de a cada 0,5 a 2 s. Se o host fechar WebSockets, tudo continua funcionando, só um pouco mais devagar.

As salas ficam na memória. Cada pessoa guarda um **token de lugar**, cifrado pelo servidor com AES-GCM, com tudo o que
é preciso para reconstruir a sala. Quando o servidor reinicia, o primeiro que voltar recria a sala, com a mesma senha e
os mesmos lugares. As transmissões não percebem.

### Grupos e o painel do dono

Por padrão, qualquer pessoa com o endereço pode usar um servidor. O dono pode fechá-lo: em `/admin`, cria grupos, cada um
com uma palavra-chave e um número de lugares, e liga a chave que exige uma. A partir daí, todos digitam a palavra-chave uma vez.

- A palavra-chave certa dá ao dispositivo uma **passagem** que vale por 7 dias e é renovada a cada visita. O navegador guarda em um cookie `HttpOnly`, e o app nas configurações. O servidor guarda apenas o SHA-256 dela.
- Uma passagem vale para uma pessoa em uma sala por vez, a própria ou a de outra pessoa. Entrar em outra sala deixa a anterior.
- Quem estava em uma sala quando a palavra-chave foi ligada termina a chamada e digita a palavra-chave na próxima vez.
- Um lugar pertence ao dispositivo. O app também envia um hash do ID de instalação do sistema, feito só para aquele servidor, então reinstalar devolve o mesmo lugar. Depois de 7 dias sem uso o lugar fica livre, e depois de 60 o registro é apagado.
- Remover alguém encerra a sala dele na hora e bloqueia aquela passagem e aquele computador.
- O painel tem uma conta só. A senha é guardada como hash scrypt com sal, as sessões são `HttpOnly` e `SameSite=Strict`, e as tentativas erradas são limitadas. A primeira senha precisa de um link de uso único: o servidor o imprime ao iniciar, ou ele sai de `node scripts/admin-key.mjs`.
- Tudo fica em `groups.json` e `admin.json`, na pasta de dados, legível só pelo usuário que roda o servidor. As palavras-chave são cifradas ali. Esqueceu a senha? Apague `admin.json` e reinicie.

### Captura

- **Linux:** o portal ScreenCast para a imagem. Para o som, os nós do PipeWire são ligados um a um, depois que uma regra avalia o programa e toda a família de processos dele. Na dúvida, o som fica de fora. Scripts do KWin informam a posição das janelas. O Flatpak roda só a interface dentro do sandbox: o engine precisa enxergar processos e o KWin, então roda no host (`app/sandbox.mjs`).
- **Windows:** Windows Graphics Capture para a imagem e WASAPI process loopback para o som.
- Duas camadas: a qualidade escolhida e uma leve para miniaturas (480p30, 1,2 Mbps), codificadas só quando alguém precisa. Com placa de vídeo, até mais duas para espectadores que escolhem outra qualidade. A estimativa de banda é o GCC do pion, com uma recuperação mais rápida por cima.

### Atualizações

`app/updates.mjs` procura uma versão quando o app abre e a cada poucas horas, e nunca baixa enquanto você está em uma
sala. O repositório Flatpak é assinado com GPG e verificado pelo próprio Flatpak. Os outros dois leem o `update.json` da
última release: uma assinatura Ed25519 cobre a versão, os tamanhos e o SHA-256 dos arquivos, e a chave pública vem dentro
do app. Um arquivo que não bate é descartado, e a versão atual continua funcionando.

## Desenvolvimento

Você precisa de [Node.js](https://nodejs.org) 24, [Go](https://go.dev) 1.26 e dos arquivos de desenvolvimento do GStreamer
(Fedora: `gstreamer1-devel gstreamer1-plugins-base-devel`).

```sh
npm start                                                # servidor de sinalização em http://localhost:7800
(cd engine && go build -o bin/ghostseat-engine ./cmd/engine)
cd app && npm install && npm start                       # o app, usando o servidor acima
```

`GHOSTSEAT_SERVER=https://endereco` faz o app usar outro servidor.

### Testes

```sh
npm test                          # lógica do servidor, do atualizador e da interface
(cd engine && go test ./...)       # engine
cd tests && npm install          # testes de tela: apps e navegador reais, sem janela e sem barulho
```

| Teste de tela | O que cobre |
| --- | --- |
| `end-to-end.mjs` | Criar, entrar, transmitir, assistir, e um servidor que cai e volta |
| `room.mjs`, `clicks.mjs`, `dialogs.mjs` | Quadros, botões que respondem em toda a área, diálogos que nunca mudam de tamanho sozinhos |
| `panel.mjs` | Palavra-chave no app e no navegador, e o painel do dono desde a primeira senha até remover alguém |
| `host.mjs` | O app do servidor: porta, endereço, painel sem login, e um cliente que muda para ele |
| `settings.mjs`, `camera.mjs` | Limites, avisos, câmera |
| `floating-window.mjs` | Janela flutuante ao lado de um Discord falso, dentro de um KWin invisível |
| `sound-split.mjs` | Discord e o próprio app ficam fora do som capturado, em um PipeWire privado |
| `flatpak-update.mjs`, `file-update.mjs` | Instalar uma versão, atualizar para a seguinte, abrir de novo |
| `slow-network.mjs` | A imagem não trava quando uma conexão residencial simulada perde pacotes |
| `hide-and-show.mjs`, `crash.mjs`, `av-sync.mjs` | Imagem depois de ocultar, queda do app, atraso entre áudio e vídeo |

### Releases

Envie uma tag como `v0.5.0-beta`. O [workflow](.github/workflows/release.yml) compila tudo, instala em máquinas Windows e
Linux limpas, roda os testes de tela, atualiza da versão atual para uma posterior e só então publica. Um push para a branch
`rehearsal` faz o mesmo, sem publicar.

Segredos do repositório: `GHOSTSEAT_SERVER` (endereço do servidor colocado no app), `GHOSTSEAT_UPDATE_KEY` (Ed25519) e
`GHOSTSEAT_FLATPAK_KEY` (GPG). Em um fork, crie suas próprias chaves e substitua `app/update-key.pub`.

## Hospede seu próprio servidor

O servidor só apresenta uma pessoa à outra: nenhum vídeo passa por ele, então qualquer computador dá conta. Ele precisa de
um **endereço https que todos consigam abrir**.

### 1. Coloque um servidor no ar

Escolha um jeito. Outros, como um PC em casa com domínio próprio ou uma hospedagem compartilhada com Node.js, estão em
[docs/hosting.md](docs/hosting.md) (em inglês).

**No seu PC, para testar ou para uma noite.** Não precisa mexer no roteador.

1. Instale o **Ghostseat Server**.
   - Windows: [Ghostseat-Server-Setup.exe](https://github.com/wycktor-dev/ghostseat/releases/latest/download/Ghostseat-Server-Setup.exe)
   - Linux: `flatpak install --user https://wycktor-dev.github.io/ghostseat/ghostseat-server.flatpakref`
2. Abra o programa. O servidor já está rodando.
3. Em **Acesso pela internet**, escolha **Endereço temporário** e aceite o download.
4. Espere aparecer **Endereço acessível pela internet**, o que levou uns dez minutos nos nossos testes. Depois copie o endereço: é dele que seus amigos precisam.

O endereço vem da Cloudflare, de graça e sem garantia, e muda sempre que o servidor abre. Se ele não ficar
pronto em vinte minutos, escolha **Desativado** e depois **Endereço temporário** de novo para receber outro.

**Em uma VPS, sempre no ar, com o seu domínio.** Você precisa do Docker.

1. Aponte o domínio para o IP da VPS e libere as portas 80 e 443 no firewall dela.
2. Rode isto nela, com o seu domínio na terceira linha:

   ```sh
   curl -L https://github.com/wycktor-dev/ghostseat/releases/latest/download/Ghostseat-Server.tar.gz | tar -xz
   cd ghostseat-server
   echo "GHOSTSEAT_DOMAIN=ghostseat.exemplo.com" > .env
   docker compose up -d
   docker compose logs server | grep admin
   ```

3. A última linha mostra um link que termina em `/admin#` e uma chave. Se não aparecer nada, espere alguns segundos e rode essa linha de novo. Abra `https://seu-dominio/admin#chave` e crie a senha do painel.

O certificado vem sozinho, e as atualizações também, quando não há sala aberta.

### 2. Escolha quem entra

Enquanto você não fizer isto, qualquer pessoa com o endereço pode criar salas.

1. Na janela do Ghostseat Server, ou em `/admin` na VPS, clique em **Adicionar grupo** e dê uma palavra-chave a ele.
2. Ligue **Exigir palavra-chave** e confirme.
3. Envie o endereço e a palavra-chave para os seus amigos.

### 3. Configure os aplicativos

Cada pessoa que vai **criar salas** faz isto uma vez:

1. Na tela inicial do Ghostseat, ao lado de **Servidor**, clique em **Alterar**.
2. Cole o endereço e clique em **Usar servidor**.
3. Digite a palavra-chave, se houver.

Ou abra o endereço em um navegador, no computador que tem o app, e clique em **Usar no aplicativo**.

- **Para só entrar em uma sala, não precisa mudar nada:** o link dela já leva ao servidor certo. O código curto só funciona em um app que usa o mesmo servidor.
- **Para voltar** ao servidor que veio com o app: **Alterar** e depois **Usar o padrão**.
- Com um endereço temporário, repita isto sempre que ele mudar.

### Para quem roda na mão

- Comando para iniciar: `npm start`, com Node.js 20 ou mais recente. Todas as opções estão em [.env.example](.env.example), e nenhuma é obrigatória.
- Mantenha a pasta de dados fora da pasta do programa se a hospedagem substituir tudo a cada deploy. A chave que protege as salas abertas, os grupos e a senha do painel ficam ali.

Medido em um plano compartilhado pequeno, um processo atende muito mais gente do que os amigos precisam: 400 pessoas conectadas
usaram menos de 1% de um núcleo e 90 MB. Os limites que importam são os da própria hospedagem.

## Segurança e privacidade

- A mídia é cifrada de ponta a ponta pelo WebRTC (DTLS-SRTP). O servidor nunca a vê.
- Ser direto também significa que **as pessoas na mesma sala podem ver o endereço IP umas das outras**, como em qualquer app ponto a ponto.
- Os códigos das salas são aleatórios, as senhas são guardadas com scrypt, e tentativas erradas têm limite por pessoa e por servidor.
- Nada é gravado, e não há telemetria. O log de depuração só é copiado quando você pede, sem nomes, links ou endereços.

## Limites conhecidos

- O Discord aberto em uma **aba do navegador** não pode ser separado do resto do navegador. Use o app do Discord.
- Fora do KDE, o Wayland não deixa um app se colocar por cima. A janela flutuante precisa ser fixada manualmente.
- Sem relé, algumas redes não conseguem conectar. Uma VPN de qualquer lado é o motivo mais comum.
- Transmitir exige o app. O navegador só assiste e compartilha câmera.

## Apoie o projeto

O Ghostseat é gratuito, sem anúncios e sem nada bloqueado. Se ele for útil para você, dá para mandar uma
gorjeta por [Pix](https://livepix.gg/wycktor) ou, de fora do Brasil, pelo [Buy Me a Coffee](https://buymeacoffee.com/wycktor).

## Licença

[AGPL-3.0](LICENSE). Créditos em [CREDITS.md](CREDITS.md).
