**On Windows, the stream looks for a better way through the graphics card when a game takes its frames.**

- **AMD cards:** if a game leaves the stream with few frames for some seconds, it tries other ways through the card by itself and stays with the best one. One of them prepares the picture away from the queue the game fills. The picture stops for a moment at each change. It never limits the game and never goes to the processor by itself. Please report how it goes: it could not be tested here on such a card.
- **AMD cards:** adjusting the quality to the connection no longer restarts the encoder over and over.
- Changing to a window that does not open no longer ends the stream: the one before goes on.
- Minimized windows are now in the list. An old game in full screen used to be missing from it. Choosing one brings it back to the screen.
- The debug log says how long the stream waits for the card. Copy it before closing the app.

What came in 0.9.1: [release notes](https://github.com/wycktor-dev/ghostseat/releases/tag/v0.9.1-beta).

### Install

Already have it? It updates by itself. Otherwise:

**Windows:** download `Ghostseat-Setup.exe` and open it. Windows warns about an unknown publisher, because the installer has no paid signature. Choose *More info* and then *Run anyway*.

**Linux:**

```sh
flatpak install --user https://wycktor-dev.github.io/ghostseat/ghostseat.flatpakref
```

No Flatpak? `Ghostseat-Linux.AppImage` also updates itself.
