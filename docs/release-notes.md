**The capture on Windows was remade, a stream asks less of the computer, and a problem is easier to report.**

On Windows:

- The stream now works only when the screen has a new picture, instead of 60 times per second always. The capture and the encoder are apart in the graphics card, and the picture goes straight to the encoder. It is how Sunshine does it. It replaces the search of 0.9.2. You still pick a screen or a window, and 30 or 60 FPS.
- The frames per second shown are the ones the game really gives.
- It could not be tested here on a real AMD or NVIDIA card with Windows. Please report how it goes.

On Windows and Linux:

- Your own preview is smaller (720p at 30 FPS) and pauses while the app is minimized or entirely behind another window. The others see no difference.
- The automatic bitrate still starts in the middle, climbs in smaller steps, and falls at once to what the connection takes.
- **Check** for updates and **Copy log** work inside a room. A new version downloads after leaving it.
- The log stays in a file on your computer. **Copy log** takes this session and **Export log** all of them. If the app closes with an error, or a stream or a room fails, the first screen says so and offers the log of the session that failed.
- The quick test of the computer stops when a real stream starts.

What came in 0.9.2: [release notes](https://github.com/wycktor-dev/ghostseat/releases/tag/v0.9.2-beta).

### Install

Already have it? It updates by itself. Otherwise:

**Windows:** download `Ghostseat-Setup.exe` and open it. Windows warns about an unknown publisher, because the installer has no paid signature. Choose *More info* and then *Run anyway*.

**Linux:**

```sh
flatpak install --user https://wycktor-dev.github.io/ghostseat/ghostseat.flatpakref
```

No Flatpak? `Ghostseat-Linux.AppImage` also updates itself.
