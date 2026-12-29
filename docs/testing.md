# What was tested

Results and the decisions they led to. Details with addresses stay out of the repository.

## Not tested for real

Automated tests pass on Windows and Linux with the published installers. Real use is still missing for:

- **Windows 10 or 11 with an NVIDIA, AMD or Intel card.** The installer, capture and sound only ran on a GitHub machine without a graphics card.
- **Discord itself in a call on Windows.** The test used a sound program named `Discord.exe`.
- **A real camera on Windows.** On Linux it worked.
- **A game**, and how many frames it loses, on any system.
- **A weak PC** (i3, 8 GB, integrated graphics).
- **Four people for 30 minutes** and **an hour in a row**. The longest run was 20 minutes with three.
- **CGNAT on both sides.** Two ordinary homes and a phone on 4G connected directly.
- **The exact delay** between two screens.
- **The Flatpak picking a screen in the KDE dialog.** The engine is the same one, running outside the sandbox, but a person has not done it yet.
- **An automatic update between two published versions.** It was tested with versions built for that, on both systems.

## Version 0.7, 2026-12-28

| What | How it was tested |
| --- | --- |
| Each viewer picks a quality, a third extra one is refused with a notice, and changing does not stop the picture | `watch-quality.mjs`, with a graphics card on Linux, and `hub_test.go` |
| Dragging the floating window on KDE | `floating-window.mjs`, with a simulated mouse in an invisible KDE |
| Nothing in the bar overlaps, at eight widths | `room.mjs` |
| The server of 0.6.0 replaced by this one, with groups, accesses, password and people in rooms | `server-swap.test.mjs` |
| The server app does not answer other computers unless a domain is used | `host.mjs` |
| A copy of the groups restored on the same server, and on a new one with another key and password | `server.test.mjs`, `panel.mjs` and `host.mjs` |
| The VPS package with Docker | `vps.sh` |
| The guide with a real temporary address: keyword, app, browser and a stream | By hand on 2026-12-28. Cloudflare took 9 to 12 minutes to open each address |
| The guide for a VPS without Docker, word for word | `vps-node.sh`, on a GitHub machine |

- **AMD on Windows.** With the ultra low latency setting, the driver refuses the bitrate control (`AMF_ACCESS_DENIED`). It is gone. Not confirmed yet on the card where it was seen.

## Freezing video, 2026-12-27

The owner saw the picture freeze at random moments with 0.5.0, less at 480p30, with the sound always fine. The engine can
now simulate a home connection on what it sends (`GHOSTSEAT_TEST_NET`), and a real browser counts the freezes.

| 720p60, 20 seconds | Before | Now |
| --- | --- | --- |
| Losing 0.5% of the packets | 7 fps, frozen for 12.2 s | 60 fps, no freeze |
| Upload of 12 Mbps, small router queue | 60 fps | 60 fps |

- **Cause:** a packet sent again has a number (SSRC) of its own, and pion's pacer refuses numbers it does not know. Every lost packet froze the picture until the next full frame. `engine/internal/send/pacer.go` takes its place.
- 1080p60 did not even start on a small router queue: a full frame left all at once. The same file spreads it.
- **A second cause:** after a change of quality, by hand or by the automatic reduction, the viewers were told to wait for a full frame that had already passed. The picture stood still for the 3 seconds a browser waits before asking for another. On two slow cores without a card it happened every time, and no longer does.
- Not confirmed yet on the connection where it was seen.

## The capture of Windows, remade, 2026-12-29

0.9.2 looked for another way through the card after frames went missing. 0.9.3 has a single way instead, compared step by step with
the source of [Sunshine](https://github.com/LizardByte/Sunshine):

| | Before | Now, as in Sunshine |
| --- | --- | --- |
| When it works | 60 times per second, always | When the screen has a new picture. A still one goes out at half the pace |
| Devices of the card | One for the capture and the encoder | One for each |
| Steps | Mixer, then the encoder | Straight to the colours and size of the encoder |

What is ours: the conversion runs in the queue that computes, with Direct3D 12, and not in the one that draws. The way of 0.9.1 stays as
the reserve, when the card does not take the new one. A black picture is read back at the start to be sure of it.

**On a GitHub machine with Windows, which has no graphics card** (Windows draws with the CPU, so these show what gives way first, not what
a real card takes):

| Test | Way of 0.9.1 and 0.9.2 | New way |
| --- | --- | --- |
| Another program drawing without a limit | 17 to 22 frames of the 30 it tries to send | every one there was: 14 of 14, 18 of 18 |
| Almost no memory left (270 to 600 MB) | almost stops, and comes back to 30 | the same: no clear difference |
| A program with 3D opens during the stream | 0.13 s | 0.13 s, with or without the priority |

Also there, with the new way: colours, the three kinds of mouse pointer, a turned monitor, a real window, one that was minimised, 60
changes of source and quality in a row, 200 seconds with the same memory, the resolution changing and coming back, the driver starting over
(it goes on through the reserve), and the screen locked (`composer_windows_test.go`, `stress_windows_test.go`).

**The memory of the app on that machine**, only what each process has for itself: 148 MB on the first screen, 172 in a room, and about 360
streaming (`measure-memory.mjs`). Of these, 170 are the engine, against 128 with the way of 0.9.2: without a graphics card the pictures of the
card are in this memory. On a computer with one, the driver of the card decides most of it. Nothing was cut: what is left to take out would
change how the app isolates its processes.

**Not tested, for lack of the hardware:** a real AMD, NVIDIA or Intel card with Windows, a game in exclusive full screen, HDR, two monitors
with different rates, a laptop with two cards, and a computer that sleeps and wakes.

**Two games of the owner's friends.** On the RX 460, the encoder delivered 2 to 17 of 60 frames with 0.9.1. On a computer with an NVIDIA card,
the memory went from 229 to 16 MB free with the CPU at 100% when the game loaded, and everything stuttered for 15 seconds. In that log, the
app took 3 to 4% of the CPU without the preview and 11 to 15% with it, and sent 28 to 31 Mbps with an estimate of 7. Hence the small preview
that pauses, and the automatic bitrate that falls at once.

## Frames lost on Windows with a full card, 2026-12-29

The friend with the RX 460 tried 0.9.1 with two games. Windows gave the priority, and it was not enough.

- **What the log showed:** in the first game, 13 to 24 frames per second captured and 2 to 5 encoded, of 60. The size of the video did not matter: 1080p without resizing was as bad as 720p. The encoder always had its input full.
- **The encoder of AMD started over at each change of bitrate.** In GStreamer 1.28.9, any new value makes `amfh264enc` throw the encoder away with the frames it holds. The changes are now 6 seconds apart, and the ones below 20% are left out. This was not the main loss: it happened about once per stream.
- **Another way through the card (`cardqueue`).** One copy in the queue that draws, and then the size and the colours in the queue that computes, with Direct3D 12. On AMD that one runs beside the game. It was tested on a GitHub machine, which has no card: colours, pace, a real window, the screen, and changing to it and back in the middle of a stream (`composer_windows_test.go`).
- **It was not the usual way.** With less than 70% of the frames for 5 seconds, 0.9.2 tried this one, then the encoder of Windows, and stayed with the best. Taken out in 0.9.3.
- **The log** now has the name and the memory of the card, and how long a tiny piece of work waits in each queue. That tells if the queue that draws is what holds the stream.
- **Changing the source:** the new window was 16x16, and no encoder opens with that. Too small a window now counts as 1080p, and if the new source does not open, the one before goes on (`TestSourceChangeWithoutStopping`).
- **The game missing from the list:** Electron leaves out minimised windows, and an old game in full screen minimises itself when the person leaves it. The engine now lists them.
- **Not confirmed:** that any of these ways is enough on the RX 460.

## The queue of the card on Windows, 2026-12-28

On a friend's Windows with an RX 460 and 0.8.1, a game at 100% of the card took frames from the stream. With V-Sync, or
with hardware acceleration off, it was fine.

- **Cause, from the code:** the way around the queue of the game (0.8.0) is only for Linux. On Windows the mixer and the colours are drawn in the same queue as the game.
- **Priority.** The engine now asks Windows to go ahead of the game, like OBS and Sunshine. On a GitHub machine Windows gave the class "high", also to a program without the privileges of an administrator. Never "realtime", which freezes the encoder of some NVIDIA drivers.
- **What the others do:** on an AMD card, OBS (without hardware scheduling) and Sunshine ask for "realtime", one step above ours, and warn that it may need an administrator. Ghostseat does not ask to be one. If "high" is not enough on the RX 460, that is one of the next things to try.
- **One step less.** The mixer already delivers the colours of the encoder. The path of before stays as a reserve.
- **The log** says what Windows allowed and, when frames go missing, how many were captured and how many were encoded.
- **Not confirmed:** nobody here has a graphics card on Windows. It takes a game at 100% on the computer where it was seen.

## Bitrate, versions and the queue of the card, 2026-12-28

- **30 frames that came out at 60.** The part that leaves frames out came after the valve of each version. Opened ten minutes into a stream, it let every frame through for ten minutes to catch up, so the light version and every quality of 30 frames had half the weight per frame. It now comes before the valve (`TestEachVersionHasItsPace`).
- **The table of bitrates** went up in every quality. Similarity of the picture (SSIM) with the encoder of the owner's card, on a synthetic picture that moves all the time:

| | Old low | Low | Medium | High |
| --- | --- | --- | --- | --- |
| 480p60 | 0.60 | 0.70 | 0.74 | 0.77 |
| 1080p60 | 0.63 | 0.70 | 0.74 | 0.76 |

- **The chosen bitrate goes out:** 100% of it, with a picture that fills it (`weight.mjs`).
- **A slow connection** only gets a notice (`levels.mjs`), asks for few full frames, and does not touch what the others get (`TestNobodyChangesByThemselves`).
- **A game at 100% of the card, with frame generation:** the owner streamed without a change in the picture, on Linux with an AMD card.

## A card that opens and then refuses, 2026-12-27

On a friend's Windows with an AMD card, 0.5.0 started with `amf` and stopped a second later with `not-negotiated`, every
time. The engine called it a success when the first picture was captured, before any video was encoded.

- A stream now only goes on air after the first encoded frame. A way that fails is left out for the rest of the run, and the next one takes over, also in the middle of a stream (`TestBrokenEncoder`, and `end-to-end.mjs` with `GHOSTSEAT_TEST_BROKEN=vaapi:1`).
- The order on an AMD card is `amf` with our settings, `amf` with the ones of the driver, Media Foundation, and the CPU.
- The reason of the refusal is still unknown: nobody here has an AMD card on Windows. The warnings of the encoder now go to the log the person can copy.

## Groups and panel, 2026-12-27

| What | How it was tested |
| --- | --- |
| First password, login, wrong tries, other sessions ending | `server.test.mjs` and `panel.mjs` |
| Keyword in the app and in the browser, full group, lower limit | `panel.mjs`, with the app and three browsers |
| Seven days, seats, reinstall, removal, erasing after 60 days | `groups.test.mjs`, with a fake clock |
| Nothing readable on disk | `groups.test.mjs` and `server.test.mjs` |
| 0.5.0 and this version in the same room, both ways | By hand, with the published Flatpak |
| The same installation id inside and outside the Flatpak | By hand, on Nobara |

## Automatic updates and Flatpak, 2026-12-27

| What | How it was tested |
| --- | --- |
| Install with one command, from a signed repository | `flatpak-update.mjs`, on Nobara, in an invisible KDE |
| AppImage settings and menu entry carried over | Same test |
| `ghostseat://` links reach the copy that is open | Same test |
| Finds, downloads and opens the next version | Same test, and `file-update.mjs` for the AppImage and the Windows installer |
| Nothing is downloaded inside a room | Unit test and `flatpak-update.mjs` |
| Tampered list, wrong checksum, older version | `updates.test.mjs`: all refused |
| Discord and the app itself stay out of the sound | `sound-split.mjs`, plain and Flatpak, in a private PipeWire |
| Floating window from inside the sandbox | `floating-window.mjs` with the Flatpak |

Lessons: `--filesystem=xdg-config/x` also mounts that folder over the app's own, read-only. An app started by Chromium
cannot gain privileges, so an AppImage opened by `app.relaunch` hangs while mounting. A `flatpak-spawn` left running
keeps the sandbox open.

## First live test, version 0.3.1, 2026-12-27

The owner used the app on Linux with test participants on the same PC. It says nothing about networks.

- **Passed:** picking a screen and a window in KDE, 720p at 60 fps without stutter, a real camera next to the screen, the sound of the browser arriving and other programs staying out in window mode.
- **Blocky picture.** Someone who hid a video and showed it again, while others watched the same layer, received frames that depended on others never sent. Fixed, and `hide-and-show.mjs` reproduces it.
- **Delay that never went away.** After a stutter of the PC, the engine sent all the waiting sound at once. Viewers took that for a bad network and held back sound and picture. Measured with `av-sync.mjs`:

| | Picture | Sound |
| --- | --- | --- |
| Normal | 52 ms | 90 ms |
| After three 0.7 s stutters, before | 588 ms | 769 ms |
| After three 0.7 s stutters, now | 152 ms | 161 ms |

- **Quality slow to come back.** WebRTC's bandwidth estimate drops at once and climbs slowly. In a simulation, the picture took 41 s to get back to 80% after a hiccup, and now takes 2.5 s. On a really slow network, the number of overshoots did not change. Not seen yet on a real connection.
- **Changing the source** takes 50 ms in the engine, on the same connection.

## Floating window and short code, 2026-12-27

- **KDE:** tested on a real KWin, apart and with no screen, next to an empty window named "discord". On other Wayland desktops an app cannot place itself or stay on top: the window only shrinks, and a notice says how to pin it.
- **Windows:** the same test passed on a GitHub machine with an empty program named `Discord.exe`. It keeps the title bar there.
- **Short code:** 28 characters in 6 places, 480 million codes. Wrong guesses are limited to 8 a minute and 40 an hour per person, and 60 a minute for the whole server. With 40 rooms open and someone trying all day at the limit, the chance of hitting one is under 1%. Links are not affected.

## Hosting (shared plan with Node.js), 2026-12-27

Measured on the real server with `scripts/probe.mjs`.

| What | Result |
| --- | --- |
| HTTPS and deploys | Automatic. Each push goes live in about 20 seconds |
| Processes | Only one. Twenty requests in a row and thirty at once hit the same one |
| Answer time | About 200 ms. 400 requests, 8 at a time: none failed |
| Longest request | **55 seconds**, then error 504 |
| Requests at the same time | **Only 10.** The rest wait in line. With 80 waits of 8 seconds, 12 failed |
| WebSocket | Works. Opens in 0.65 s and stayed up for 25 minutes, until the test ended |
| WebSockets at the same time | 17 open, with the page answering normally. They do not count towards the 10 |
| Address of the caller | The last item of `x-forwarded-for` can be trusted. The first ones can be made up |

| Situation | Time between polls |
| --- | --- |
| With the bell | 10 s, and right away when it rings |
| Without the bell, someone connecting | 0.5 s |
| Without the bell, all quiet | 2 s |

- **Restart in the middle of two streams:** the videos did not stop, the room came back with the same password and seats, and a new person joined within 4.5 s.
- **Deploy with a room open, on the real host:** the new process took over in 14 s with no failed poll.

## Networks and STUN, 2026-12-27

- Google's and Cloudflare's STUN servers always answered, and are the defaults.
- **An ordinary VPN makes the network "restricted"** (one port per destination) and turns IPv6 off, the worst case for a direct connection. Whoever streams should turn it off.

Test video at 720p60, about 4 Mbps, room on the real host:

| Streams | Watches | Connected | Time | Frames | Round trip | Loss |
| --- | --- | --- | --- | --- | --- | --- |
| App on Linux, ordinary home | Chrome on Windows, another home | Yes, direct IPv4 | 0.5 to 0.7 s | 59 fps | 22 ms | 0% |
| App on Windows, another home, no IPv6 | App on Linux | Yes, direct IPv4 | 0.4 to 0.6 s | 59 fps | 18 to 23 ms | 0% |
| App on Linux | App on Windows, another home | Yes, direct IPv4 | 0.4 to 1.6 s | 59 fps | 19 to 27 ms | 0% |
| App on Linux | Phone browser on 4G | Yes | not noted | not noted | not noted | not noted |

## Capture and sound on Linux, 2026-12-27

Nobara, KDE Plasma 6.8, RX 9060 XT, Mesa 26.3, GStreamer 1.28.

- **Hardware encoding (VA-API):** 720p60 and 1080p60 at 60 fps with a test picture. The first picture leaves in under 0.1 s, and a keyframe asked by someone who joins in 17 ms.
- **Swapped colours.** RGBA given to `vapostproc` comes out with the channels out of order on this card. BGRA, RGBx and NV12 are fine. We feed NV12, and the end-to-end test checks the seven colours.
- **DMA-BUF** between OpenGL and the encoder did not work here. Each frame goes through memory once, about 2 ms of CPU.
- **Discord in a real call** stayed out, and a friend in another home heard the video playing in the browser and not their own voice.
- **EasyEffects** is in use on this PC. We take each program's sound before it, so the voices it treats do not get in.

## Windows, 2026-12-27

GitHub machines with Windows Server 2025, no graphics card, virtual sound card.

- **Sound per program** (WASAPI, one program at a time with its children, mixed by us). With two programs playing different tones, one of them named `Discord.exe`: the music arrived at -12 dB and the Discord one at -124 dB, which is silence.
- **Discord as a child of another program.** A program that was already playing opened a `DiscordPTB.exe`: the whole program went silent before Discord was heard.
- **Capture.** The screen and a Notepad window arrived at 30 fps, encoded by the CPU. Changing quality took 25 ms.
- **Encoders.** The order is NVIDIA, AMD, Intel, the generic Windows one (only when it runs on the card) and the CPU. The first three could not be tested: if one refuses to open, the engine tries the next.
- **Compiler trap.** The GStreamer package brings old MinGW libraries. Mixed with the compiler's own, the program does not even open ("pseudo relocation out of range").

## Quality that adapts, 2026-12-27

- **Two layers:** the chosen one and a light one, 480p at 30 fps and 1.2 Mbps, encoded only when someone needs it.
- **With the CPU limit tight on purpose**, the stream went from 1080p to 720p without stopping.
- **AMD on Linux** delivered 20% more bitrate than asked. Fixed: 8 Mbps asked, 7.96 measured.
