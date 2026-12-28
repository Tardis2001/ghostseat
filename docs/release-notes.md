**Every viewer gets the full quality, and nothing changes by itself.**

### Watching

- A gear on each video picks its size and frame rate, only for you and only for that stream. The settings have the standard for all of them.
- On a slow connection the app tells you to pick a lower quality, instead of changing it by itself.
- A phone held upright gets the full quality.
- Fixed: qualities of 30 FPS could arrive at 60, with a worse picture.

### Streaming

- The bitrate has levels: automatic, low, medium and high, with a higher number for every quality. In the share dialog you can also set your own.
- The bitrate you choose is the one that goes out, and a viewer with a bad connection no longer lowers it for the others.
- On Linux with an AMD or Intel card, the picture is prepared in the video part of the card. A game at 100% of the card no longer stutters the stream.
- The app only warns when the computer runs short of graphics card, CPU or memory, with a button to lower the quality.

### Settings

- Three groups: when streaming, when watching, and general.
- Two sliders take the place of the profiles: the bitrate, and how much of the computer the app may use. Moving any detail makes it your own.
- The debug log says if a freeze came from the computer or from the network.

### Hosting your own server

- The panel can create a key that only downloads the copy of the groups, for automatic copies.

### Install

Already have it? It updates by itself. Otherwise:

**Windows:** download `Ghostseat-Setup.exe` and open it. Windows warns about an unknown publisher, because the installer has no paid signature. Choose *More info* and then *Run anyway*.

**Linux:**

```sh
flatpak install --user https://wycktor-dev.github.io/ghostseat/ghostseat.flatpakref
```

No Flatpak? `Ghostseat-Linux.AppImage` also updates itself.
