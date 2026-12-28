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
<a href="#instalação">Instalação</a> · <a href="docs/pt-BR/using.md">Guia</a> · <a href="docs/pt-BR/hosting.md">Hospedar um servidor</a> · <a href="docs/pt-BR/examples.md">Exemplos</a> · <a href="docs/pt-BR/troubleshooting.md">Problemas comuns</a> · <a href="https://github.com/wycktor-dev/ghostseat/releases">Versões</a>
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

> **Beta.** Um projeto pessoal, usado por amigos. A interface está em português do Brasil e em inglês.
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

## Comece por aqui

1. Instale o app no computador que vai transmitir.
2. Clique em **Alterar**, ao lado de **Servidor**, e cole o endereço do seu. O app vem com o servidor do autor, que é fechado para os amigos e pede uma palavra-chave.
3. Clique em **Criar sala**, envie o link e clique em **Transmitir**.

Não tem servidor? O Ghostseat Server cria um no seu PC em poucos cliques: [hospedar para 5 amigos](docs/pt-BR/examples.md#hospedar-para-5-amigos-no-meu-pc-por-uma-noite).

| Guia | O que tem nele |
| --- | --- |
| [Como usar o app](docs/pt-BR/using.md) | Salas, transmitir, assistir, taxa de bits e upload, configurações |
| [Hospedar um servidor](docs/pt-BR/hosting.md) | No seu PC, com domínio, em uma VPS ou em hospedagem compartilhada. Grupos, limites, cópias e como configurar os apps |
| [Exemplos](docs/pt-BR/examples.md) | Do começo ao fim: uma noite com amigos, um servidor sempre no ar, um jogo, ajudar alguém, o celular |
| [Problemas comuns](docs/pt-BR/troubleshooting.md) | O que cada mensagem quer dizer e o que fazer |
| [Como funciona](docs/pt-BR/architecture.md) | As partes, a conexão e o protocolo |
| [Desenvolvimento](docs/pt-BR/development.md) | Compilar, testar e publicar |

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
