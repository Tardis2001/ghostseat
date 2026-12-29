# What we learned from other projects

## Openlive, `helper` folder (AGPL-3.0)

Read at the version of 2026-12-24.

| Part | What it does | What we do with it |
| --- | --- | --- |
| `internal/portal` | Opens the system dialog that picks a screen or window | Reused |
| `internal/compositor` | Finds in KWin which window was picked, and its program | Reused. It fails inside a Flatpak, where KWin cannot see the script file. Our engine runs outside the sandbox |
| `internal/audio` | Links only the sound of one program and its children | Reused, plus a mode for "everyone except these" |
| `internal/media` | Captures, scales and encodes on the graphics card | Reused |
| `internal/rtc` | Sends once to a media server (SFU) | Rewritten: here it is one connection per person, sharing the same encoded video |

Details that cost them a lot, and that we keep:

- Frames must follow the real clock, or viewers pile up seconds of delay.
- Keyframe requests are grouped: many at once become one frame.
- On AMD and Intel, each quality change makes a keyframe, so changes are spaced out.
- A window that changes size restarts only the capture, not the encoder.
- When the program is silent, the engine sends silence, so the sound never needs renegotiating.

## Backseat (MIT)

Read at the version of 2026-12-23.

**Windows sound without Discord.** Windows captures one program with its children, or everything except one. Since at
least two have to stay out, the answer is to capture each program and mix them, refreshing the list every 2 seconds.
Lessons: the mix needs constant silence to keep going, its clock cannot come from a program that may close, and a
capture can go mute without warning, so it is compared with the Windows meter and restarted.

**Programs that replay what they hear.** SteelSeries Sonar, Voicemeeter, GoXLR, Wave Link, Nahimic, Sonic Studio and
FxSound would bring the Discord voices back. They always stay out. On Linux the same goes for EasyEffects and any
virtual output.

**One side behind CGNAT.** If only one side changes ports per destination, a path can be forced open: that side opens
many ports at once, and the other tries random ports until one matches. It does not work when both sides do it, and a
browser cannot open ports. Not implemented.

**Slow connection of one viewer.** Each quality in use is encoded once and each viewer gets one of them.

## Sunshine (GPL-3.0)

Read at commit `a8168c2`, for the capture on Windows. No code was copied.

- It waits for a new picture and only then works (`display_base.cpp`), with half the pace for a still screen (`video.cpp`).
- The capture and the encoder have devices of their own. A comment there explains that, with one, the capture holds a lock and the encoder starves.
- One drawing takes the picture straight to the colours and size of the encoder.
- It asks for the highest priority in the card. We ask for the one below, which needs no administrator.
