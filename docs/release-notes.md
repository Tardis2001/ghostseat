**First beta. New interface, automatic updates and a Flatpak for Linux.**

### New

- **Automatic updates** on Windows and Linux. The new version arrives in the background, never while you are in a room, and waits for you to restart. If you leave it for later, it is applied when you close the app.
- **Linux: install with one command.** The Flatpak updates itself and brings your settings from the AppImage.
- **Stop watching** a stream without leaving the room, and come back whenever you want. Each stream is independent.
- **Floating window** with the whole room inside: every tile and every button, in any size.
- **Settings** rebuilt: Automatic, Light, Quality and Custom profiles, sliders, and a manual bitrate limit.
- **Room timer** in the top left corner, the same for everyone.
- New icon.

### Better

- Buttons show the current state: a crossed-out camera means the camera is off.
- Changing the shared window or screen has its own button, next to the one that stops the stream.
- The invite with the room code floats in the top right corner and leaves when someone joins.
- Dialogs no longer grow on their own while something loads, and they close with an animation.
- The sound of the browser always goes along with the screen. The Discord **app** never does. A call open in a browser tab cannot be separated from the browser.
- Every text was rewritten.

### Known issue

- **Windows:** if the app crashes in the middle of a stream, `ghostseat-motor.exe` can stay open for a while. Closing it in the Task Manager is safe. Already fixed for the next version.

### Install

**Windows:** download `Ghostseat-Setup.exe` and open it. Windows warns about an unknown publisher, because the installer has no paid signature. Choose *More info* and then *Run anyway*. This is the last time you install it by hand.

**Linux:**

```sh
flatpak install --user https://wycktor-dev.github.io/ghostseat/ghostseat.flatpakref
```

No Flatpak? `Ghostseat-Linux.AppImage` also updates itself.
