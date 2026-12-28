# Using Ghostseat

[Português](pt-BR/using.md) · [Host a server](hosting.md) · [Examples](examples.md) · [Common problems](troubleshooting.md)

The interface is in Brazilian Portuguese. Here each button has its name on the screen in bold, with the meaning next to it.

## Install

| Where | How |
| --- | --- |
| Windows 10 and 11 | [Ghostseat-Setup.exe](https://github.com/wycktor-dev/ghostseat/releases/latest/download/Ghostseat-Setup.exe). Windows warns about an unknown publisher: *More info*, then *Run anyway* |
| Linux, with Flatpak | `flatpak install --user https://wycktor-dev.github.io/ghostseat/ghostseat.flatpakref` |
| Linux, without Flatpak | [Ghostseat-Linux.AppImage](https://github.com/wycktor-dev/ghostseat/releases/latest/download/Ghostseat-Linux.AppImage). Allow it to run and open it |
| Phone, or a computer without the app | Nothing to install: open the link of the room in the browser. It watches and turns the camera on, but does not stream |

The app updates by itself, never while you are in a room.

## The server

Every room is created on a server, which only introduces people to each other. The first screen shows which one the app
uses, next to **Servidor** (server).

The app comes set to the server of this project, which is **closed to the author's friends** and asks for a keyword. If
nobody gave you one, [host your own](hosting.md) or use the one of a friend: click **Alterar** (change), paste the address
and click **Usar servidor** (use server). **Usar o padrão** (use the default) goes back to the one that came with the app.

The keyword is typed once. It is asked again after 7 days without using the app.

## Create a room and invite people

1. Type your name and click **Criar sala** (create room). **Adicionar senha** (add a password) is optional.
2. Send the 6-character code or the link. The bar at the bottom has **Copiar link** (copy link).

- The **link** works for everybody: it leads to the right server, in the app and in the browser.
- The **code** is easier to dictate, but only works in an app or page that uses the same server.
- The server may ask for its keyword even from whoever comes by the link.

A room exists while someone is in it. Whoever created it can take people out.

## Join a room

- **By the code or the link, in the app:** **Entrar em uma sala** (join a room).
- **By the link, in the browser:** open it, type your name and click **Entrar** (join).

## Stream

1. Click **Transmitir** (stream).
2. Pick what goes out:
   - **Janela** (window): a game or program, with only its own sound.
   - **Tela inteira** (whole screen): everything, with the sound of the computer.
3. Pick the size, the frames per second and the bitrate, and click **Transmitir**.

On Linux, the system may ask again which window or screen to share. That is its own permission dialog.

- **The Discord app never goes in the sound.** Discord open in a browser tab does, because it cannot be told apart from the rest of the browser.
- **Trocar janela ou tela** (change the window or screen) swaps the source without dropping the viewers.
- A minimized window shows black to the viewers.
- Several people can stream at the same time.

### Bitrate and upload

The video goes straight from your computer to **each** viewer, so your upload is the bitrate times the number of viewers.

| Mbps per viewer | **Baixo** (low) | **Médio** (medium) | **Alto** (high) |
| --- | --- | --- | --- |
| 480p 30 | 2 | 3.5 | 6.5 |
| 480p 60 | 3 | 5.5 | 10 |
| 720p 30 | 4 | 7 | 13 |
| 720p 60 | 6 | 11 | 20 |
| 1080p 30 | 9 | 16 | 30 |
| 1080p 60 | 12 | 22 | 40 |

**Automático** (automatic), the default, starts in the middle and moves between those three with the connection. The other
levels are fixed. **Personalizar taxa de bits** (customize the bitrate) sets a number of your own, only for that quality.

For example, 1080p 60 on **Médio** for 4 viewers takes 88 Mbps of upload. With less than that, pick a lower level or quality.

## Watch

- Streams start being watched by themselves. Click a tile to enlarge it, and again to shrink it.
- The **gear on the video** picks the size and frames per second, only for you and only for that stream. **Resolução ao assistir** (resolution when watching), in the settings, is the standard for all of them.
- **Parar de assistir** (stop watching) frees your download and the upload of whoever streams.
- **Tela cheia** (full screen) and **Janela flutuante** (floating window) are at the bottom right. The floating window, only in the app, stays on top of the game, next to Discord.
- If your connection does not keep up, a notice says so and nothing changes by itself: pick a lower quality in the gear.

## Settings

**Configurações** (settings) has three groups.

- **Ao transmitir** (when streaming): the level of the bitrate, a limit for the whole upload, and how much of the computer the app may use. The app never lowers anything by itself: it warns, with a button to lower the quality.
- **Ao assistir** (when watching): the standard quality for the streams you watch.
- **Geral** (general): hardware acceleration and sounds.

**Personalizado** (custom) starts from the values of the level that was there and lasts until you choose another level.

## Privacy

- The video and sound are encrypted and go straight from one person to the other. The server never sees them.
- For that same reason, **people in a room can see each other's IP address**.
- Whoever runs the server sees the names and IP addresses of who uses it.
- Nothing is recorded, and the microphone is never requested.
