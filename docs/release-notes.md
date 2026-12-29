**The update and log buttons work inside a room.**

- **Check** in Settings did nothing while in a room. It now answers, and says if there is a new version. It downloads after leaving the room, so it does not compete with the stream.
- **Copy log** copies at the click, and no longer opens a window with the text.
- The quick test of the computer now stops when a real stream starts. On a slow computer both used to run at once.

What came in 0.9.2: [release notes](https://github.com/wycktor-dev/ghostseat/releases/tag/v0.9.2-beta).

### Install

Already have it? It updates by itself. Otherwise:

**Windows:** download `Ghostseat-Setup.exe` and open it. Windows warns about an unknown publisher, because the installer has no paid signature. Choose *More info* and then *Run anyway*.

**Linux:**

```sh
flatpak install --user https://wycktor-dev.github.io/ghostseat/ghostseat.flatpakref
```

No Flatpak? `Ghostseat-Linux.AppImage` also updates itself.
