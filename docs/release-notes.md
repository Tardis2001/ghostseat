**Video that does not freeze on a lost packet, every quality from 360p to 1080p, groups with a keyword, and an app to host your own server.**

### New

- **Every quality** from 360p to 1080p, each one at 30 or 60 FPS.
- **Statistics** on top of each stream, turned on in the settings: bitrate, FPS, latency, loss, and what goes out to each person.
- **Bitrate** by hand up to 50 Mbps per viewer. It was 20.
- **Who is watching.** Each stream shows how many people watch it, and who they are.
- **Groups.** The owner of a server can ask for a keyword on first use. Each group has its own keyword and a number of seats, and access lasts while the person keeps coming back at least once every 7 days.
- **Owner's panel** at `/admin`, behind a login: create, edit and remove groups, take one person out, change a keyword, and see rooms and people live.

- **Ghostseat Server.** Open it and your computer is a server for your friends, with the panel in the window. There is also a version without a screen for a VPS. Guide in [docs/hosting.md](https://github.com/wycktor-dev/ghostseat/blob/main/docs/hosting.md).
- **Choose the server** in the settings of the app.

### Better

- **Video that froze while the sound went on.** Packets lost on the way were never sent again. Now they are, and each frame leaves spread over a few milliseconds instead of all at once.
- **Streaming that stopped after a second** on some graphics cards. The app now waits for real video before going on air, and moves to the next encoder by itself when a card refuses.
- **Windows:** a program that closed its sound at the wrong moment brought the whole stream down. Fixed, and if the capture engine ever closes, the stream comes back by itself.
- **Video that stopped for three seconds** after the quality changed, by hand or by itself.
- The Ghostseat window now shows when you stream the whole screen, so you can teach someone how to use it. Its sound still stays out, and the room code is covered.
- In full screen, the controls hide when the mouse stops, wherever it is. A double click no longer opens full screen.
- Things that happen together make a single sound: leaving while streaming only plays the sound of leaving.
- **Windows:** the capture engine always closes with the app, even after a crash.
- The whole code is now in English, and so are the environment variables of the server. The old names still work.

### Install

Already on 0.5.0? It updates by itself. Otherwise:

**Windows:** download `Ghostseat-Setup.exe` and open it. Windows warns about an unknown publisher, because the installer has no paid signature. Choose *More info* and then *Run anyway*.

**Linux:**

```sh
flatpak install --user https://wycktor-dev.github.io/ghostseat/ghostseat.flatpakref
```

No Flatpak? `Ghostseat-Linux.AppImage` also updates itself.
