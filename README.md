# Ghostseat

Transmissão de tela direta entre amigos: o vídeo sai do seu PC e vai direto para o PC de quem
assiste, sem passar por um servidor de vídeo.

**Este é um projeto pessoal, para uso entre amigos.** Está em construção: hoje o que existe é a
base da conexão. Acompanhe o andamento em [docs/plano.md](docs/plano.md).

## O que é

- Um aplicativo para Windows e Linux, com dois botões: *Criar sala* e *Entrar numa sala*.
- Quem só quer assistir abre o link no navegador, sem instalar nada.
- Ninguém cria conta. A voz fica no Discord.

## Como abrir durante o desenvolvimento

É preciso ter o [Node.js](https://nodejs.org) 20 ou mais novo.

```sh
npm start        # ponto de encontro em http://localhost:7800
npm test         # testes
```

## Como publicar o ponto de encontro

O ponto de encontro é um programa Node.js pequeno, sem dependências e sem banco de dados. Serve
qualquer hospedagem que rode Node.js 20 ou mais novo, uma VPS ou o seu próprio PC.

- Comando de início: `npm start` (ou o arquivo `server/index.mjs`).
- As opções estão em [.env.example](.env.example). Nenhuma é obrigatória.
- Recomendado: defina `GHOSTSEAT_SEGREDO` com um texto longo e aleatório. Com ele, as salas
  sobrevivem a uma atualização do servidor.

## Licença e créditos

[AGPL-3.0](LICENSE). O motor de transmissão usa partes do helper do
[Openlive](https://github.com/henriquefps/openlive) (AGPL-3.0). Veja [CREDITOS.md](CREDITOS.md).
