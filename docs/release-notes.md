**Smoother streams on Windows while a game fills the graphics card.**

- With hardware acceleration, the stream now asks Windows to go ahead of the game in the queue of the card, and the picture takes one step less. Please report how it goes: it could not be tested here on a Windows computer with a graphics card.
- The debug log says if frames were missing in the capture or in the encoder. Copy it before closing the app.

What came in 0.9.0: [release notes](https://github.com/wycktor-dev/ghostseat/releases/tag/v0.9.0-beta).

### Install

Already have it? It updates by itself. Otherwise:

**Windows:** download `Ghostseat-Setup.exe` and open it. Windows warns about an unknown publisher, because the installer has no paid signature. Choose *More info* and then *Run anyway*.

**Linux:**

```sh
flatpak install --user https://wycktor-dev.github.io/ghostseat/ghostseat.flatpakref
```

No Flatpak? `Ghostseat-Linux.AppImage` also updates itself.
