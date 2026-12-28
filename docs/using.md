# Using Ghostseat

[Português](pt-BR/using.md) · [Host a server](hosting.md) · [Examples](examples.md) · [Common problems](troubleshooting.md)

The interface is in English and in Brazilian Portuguese. It starts in Portuguese on a system in Portuguese, and in English
on any other. The button with the globe, on the first screen, changes it, and so does **Language** in the settings, outside a
room.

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
uses, next to **Server**.

The app comes set to the server of this project, which is **closed to the author's friends** and asks for a keyword. If
nobody gave you one, [host your own](hosting.md) or use the one of a friend: click **Change**, paste the address
and click **Use server**. **Use the default** goes back to the one that came with the app.

The keyword is typed once. It is asked again after 7 days without using the app.

## Create a room and invite people

1. Type your name and click **Create room**. **Add password** is optional.
2. Send the 6-character code or the link. The bar at the bottom has **Copy link**.

- The **link** works for everybody: it leads to the right server, in the app and in the browser.
- The **code** is easier to dictate, but only works in an app or page that uses the same server.
- The server may ask for its keyword even from whoever comes by the link.

A room exists while someone is in it. Whoever created it can take people out.

## Join a room

- **By the code or the link, in the app:** **Join a room**.
- **By the link, in the browser:** open it, type your name and click **Join**.

## Stream

1. Click **Stream**.
2. Pick what goes out:
   - **Window**: a game or program, with only its own sound.
   - **Whole screen**: everything, with the sound of the computer.
3. Pick the size, the frames per second and the bitrate, and click **Stream**.

On Linux, the system may ask again which window or screen to share. That is its own permission dialog.

- **The Discord app never goes in the sound.** Discord open in a browser tab does, because it cannot be told apart from the rest of the browser.
- **Change window or screen** swaps the source without dropping the viewers.
- A minimized window shows black to the viewers.
- Several people can stream at the same time.

### Bitrate and upload

The video goes straight from your computer to **each** viewer, so your upload is the bitrate times the number of viewers.

| Mbps per viewer | **Low** | **Medium** | **High** |
| --- | --- | --- | --- |
| 480p 30 | 2 | 3.5 | 6.5 |
| 480p 60 | 3 | 5.5 | 10 |
| 720p 30 | 4 | 7 | 13 |
| 720p 60 | 6 | 11 | 20 |
| 1080p 30 | 9 | 16 | 30 |
| 1080p 60 | 12 | 22 | 40 |

**Automatic**, the default, starts in the middle and moves between those three with the connection. The other
levels are fixed. **Customize the bitrate** sets a number of your own, only for that quality.

For example, 1080p 60 on **Medium** for 4 viewers takes 88 Mbps of upload. With less than that, pick a lower level or quality.

## Watch

- Streams start being watched by themselves. Click a tile to enlarge it, and again to shrink it.
- The **gear on the video** picks the size and frames per second, only for you and only for that stream. **Resolution when watching**, in the settings, is the standard for all of them.
- **Stop watching** frees your download and the upload of whoever streams.
- **Full screen** and **Floating window** are at the bottom right. The floating window, only in the app, stays on top of the game, next to Discord.
- If your connection does not keep up, a notice says so and nothing changes by itself: pick a lower quality in the gear.

## Settings

**Settings** has three groups.

- **When streaming**: the level of the bitrate, a limit for the whole upload, and how much of the computer the app may use. The app never lowers anything by itself: it warns, with a button to lower the quality.
- **When watching**: the standard quality for the streams you watch.
- **General**: hardware acceleration, sounds and the language.

**Custom** starts from the values of the level that was there and lasts until you choose another level.

## Privacy

- The video and sound are encrypted and go straight from one person to the other. The server never sees them.
- For that same reason, **people in a room can see each other's IP address**.
- Whoever runs the server sees the names and IP addresses of who uses it.
- Nothing is recorded, and the microphone is never requested.
