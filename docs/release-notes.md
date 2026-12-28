**Pick the quality you watch, a floating window you can drag on Linux, and one room at a time for each person.**

### New

- **Quality to watch.** In the settings, from 360p30 to 1080p60, besides the original. If the person streaming cannot make one more version, you are told and get the closest one.
- **Copy of the groups.** The owner of a server downloads everything in one file, protected by a password, and restores it there or on a new server.
- **VPS package** with Docker: your own server with a domain and HTTPS in a few commands. Guide in [docs/hosting.md](https://github.com/wycktor-dev/ghostseat/blob/main/docs/hosting.md).

### Better

- **Floating window:** it can be dragged on Linux (KDE), and only has what you need to watch.
- **Your own preview** always shows again, also when you stream the whole screen.
- **Room code:** still covered while you stream the whole screen, now with an eye to reveal it.
- **Buttons:** stopping your stream and removing someone are red, and stopping to watch has its own icon.
- Clicking a stream to enlarge or shrink it answers at once.
- The bar at the bottom adapts to small windows without covering anything.
- The warning about the graphics card only shows when it really falls behind for ten seconds.
- **Windows:** a stream that ended out of nowhere, 59 FPS on 60 Hz monitors, and a slow start on some AMD cards.

### Servers with groups

- Each access is good for one person in one room at a time. Entering another room leaves the one before.
- Whoever was in a room before the keyword was turned on finishes that call, and needs it the next time.
- Removing someone in the panel changes the keyword by default.
- **Ghostseat Server:** other computers only reach it when you turn on access from the internet.

### Install

Already have it? It updates by itself. Otherwise:

**Windows:** download `Ghostseat-Setup.exe` and open it. Windows warns about an unknown publisher, because the installer has no paid signature. Choose *More info* and then *Run anyway*.

**Linux:**

```sh
flatpak install --user https://wycktor-dev.github.io/ghostseat/ghostseat.flatpakref
```

No Flatpak? `Ghostseat-Linux.AppImage` also updates itself.
