# UI writing guide

The interface is in Brazilian Portuguese and in English. This guide keeps every screen sounding like one product. The rules are the same in both, and the examples are in Portuguese, which is written first.

## Voice

- Write for the person using the app, never as the team explaining itself. No "we", no reasons for engineering choices.
- Neutral and direct. No jokes, metaphors or slang ("aguentar", "apertar", "segurar").
- Address the person as *você*, and only when the sentence needs it. "Seu nome" beats "O seu nome".
- Use the technical term people already see in Discord, OBS and games: CPU, GPU, RAM, FPS, upload, taxa de bits.
- Do not assume gender: "Você recebeu um convite", not "Você foi convidado".

## Form

| Where | Rule | Example |
| --- | --- | --- |
| Button, tooltip | Infinitive verb + object, up to four words, no period | Parar transmissão |
| Dialog title | Repeats the verb of the button. A question only when it asks for confirmation | Sair da sala? |
| Confirmation text | What will happen, one sentence | Sua transmissão será encerrada. |
| Setting name | A noun | Limite de CPU |
| Setting description | One or two short sentences with the effect and the numbers | Máximo por espectador. Diminui em conexões lentas. |
| Status | Gerund or noun, with an ellipsis while it runs | Conectando… |
| Toast | What was done, no period | Link copiado |
| Error | What happened, then what to do | Senha incorreta. Tente novamente. |

- Sentence case everywhere.
- Full sentences end with a period. Labels, titles, buttons and one-phrase notes do not.
- A text never appears late in a way that resizes a dialog. If it can appear, its place is reserved.

## Terms

| Use | For | Not |
| --- | --- | --- |
| transmissão, transmitir | screen sharing | live, stream, compartilhamento |
| espectador | someone watching | quem assiste, pessoas assistindo |
| sala, código, link | the room and how to enter it | chamada, convite |
| fonte | the window or screen being shared, in status texts | |
| janela flutuante | the small always-on-top window | janelinha, pop-up |
| servidor | the signaling server | ponto de encontro |
| ocultar / mostrar | hide / show | esconder |
| remover | take someone out | tirar, expulsar |
| Tente novamente | after an error | Tente de novo |

## Two languages

- A text is written in Portuguese where it is used, as `` tr`Sair da sala` ``, and in English in `web/js/en.mjs`. `tests/i18n.test.mjs` fails when one is missing.
- A sentence is never made of pieces: the order of the words changes from one language to the other. Values go in as `${…}`.
- Two texts that are the same in Portuguese and not in English get a hint after `||`, which nobody sees: `` tr`Sair||panel` ``.
- In English: *stream* for transmitir, *viewer* for espectador, *room*, *keyword*, *copy* of the groups. Plain words and short sentences, like the Portuguese.
- Leave room: a button has to fit in both. `tests/language.mjs` measures it.

## References

Google's Material communication codelab, the KDE Human Interface Guidelines (text and labels) and Microsoft's Brazilian Portuguese style guide. Discord is a reference for the terms people already know. Its sentences are not copied.
