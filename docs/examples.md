# Examples

[Português](pt-BR/examples.md) · [Using the app](using.md) · [Host a server](hosting.md) · [Common problems](troubleshooting.md)

## Host for 5 friends on my PC, for one evening

You need nothing but your PC. The address lasts until you close the server.

**You, about 15 minutes before:**

1. Install and open [Ghostseat Server](hosting.md#your-pc).
2. In **Acesso pela internet**, pick **Endereço temporário** and accept the download.
3. Click **Adicionar grupo**. Name: `Friends`. Keyword: something easy to say, such as `green apple`. Limit: 6, which is you and the five.
4. Turn on **Exigir palavra-chave** and confirm.
5. When it says **Endereço acessível pela internet**, copy the address.
6. In Ghostseat, on the first screen, click **Alterar** next to **Servidor**, paste the address and type the keyword.
7. Click **Criar sala**, and then **Copiar link**.

**Send to the group:** "Open this link and use the keyword *green apple*", with the link.

**Each friend:**

- To watch, opens the link in the browser and types their name and the keyword.
- To stream too, installs the app, clicks **Entrar em uma sala** and pastes the link.

The same person in the app and in the browser takes two seats of the group. With some friends using both, raise the limit.

**When it is over,** close it in the tray with **Encerrar servidor**. Next time the address is another one, but the group and
the keyword are still there.

## A server for the group, always on

For a group that plays every week, on a [VPS](hosting.md#vps) with a domain.

1. Create a record of type A on your domain, such as `ghostseat.example.com`, with the IP of the VPS.
2. On the VPS, run the [commands with Docker](hosting.md#vps), with that name.
3. Open the link that the last command shows, with your domain, and create the password of the panel.
4. Add a group for each circle of friends, each with its own keyword.
5. Turn on **Exigir palavra-chave**.
6. Send each circle the address and its keyword. Everyone changes the server in the app once, and never again.
7. Click **Baixar cópia** and keep the file. With it and its password, a new server gets everything back.

## Stream a game to 3 friends without hurting it

Upload of 50 Mbps, a game that uses the graphics card a lot.

1. Limit the frames of the game a little below what it reaches. That leaves room for the card to stream.
2. **Transmitir**, **Janela**, pick the game. Only the sound of the game goes.
3. 720p, 60 FPS, **Médio**: 11 Mbps for each of the 3, 33 in total. It fits in 50 with room to spare.
4. Click **Janela flutuante** to see your friends on top of the game.

**Alto** would take 60 Mbps and would not fit. With one friend on mobile data, they pick 480p 30 in the gear of the video:
only their picture changes, and your upload goes down.

## Show my computer to help someone

1. Create a room and send the link. The other person opens it in the browser, with nothing to install.
2. **Transmitir**, **Tela inteira**.
3. Pick 1080p 30: text stays sharp, and 30 frames are enough for this.

Everything on the screen shows, including notifications. The code of the room is covered by itself.

## Watch on the phone

1. Open the link of the room in the browser of the phone.
2. Type your name, and the keyword if it is asked.
3. If there is no sound, touch **Ativar som** (turn the sound on): the browser only allows it after a touch.
4. On mobile data, pick 480p 30 in the gear. At the medium level it takes 3.5 Mbps, about 1.6 GB per hour.
