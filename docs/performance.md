# Performance

All processes of the app added up. Memory is PSS, so shared pages count once. CPU is the share of the whole computer.

To repeat: `node tests/measure-app.mjs` for this app and `node scripts/measure.mjs <name>` for another one.

## Full version, 2026-12-27

Development PC: 16 logical cores, 32 GB, RX 9060 XT, Nobara with KDE. A moving test picture, captured and encoded for
real by the graphics card.

| Situation | Memory | CPU |
| --- | --- | --- |
| Idle in a room | 208 MB | 0.02% |
| Watching 1 stream at 720p60 | 237 MB | 1.1% |
| Watching 2 | 245 MB | 1.4% |
| Streaming 720p60 to 2, no preview | 335 MB | 1.4% |
| Streaming 1080p60 to 2, no preview | 319 MB | 1.6% |
| Streaming 720p60 to 2, with preview | 357 MB | 2.5% |
| Watching 2 and streaming to 2, with preview | 349 MB | 3.9% |
| Idle in the room, after all that | 240 MB | 0.04% |

| For comparison, same PC | Memory | CPU |
| --- | --- | --- |
| Discord open | 944 MB | 0.04% |
| gpu-screen-recorder at 60 fps (records only, no window, no network) | 107 MB | 0.4% |

The limits set for the project (500 MB idle, 1 GB streaming and watching two) were met with room to spare.

**20 minutes in a row**, streaming one and watching another: 380 MB at the start, 392 at 5 minutes, 394 at 10 and 394
at 15.

**What these numbers do not say**

- The window was not on screen and the video was decoded by the CPU. With the window open, the graphics card does part of that.
- Nobody measured how many frames a game loses, nor a weak PC (i3, 8 GB, integrated graphics).
- OBS was not measured.

**Where there is still something to save.** Each frame goes through main memory once, about 1% of the CPU, because the
direct path between OpenGL and the VA-API encoder did not work here. The next thing to try is feeding the capture
straight to the VA-API converter.

## The preview of the own stream, 2026-12-29

Development PC, streaming 1080p60 to one person, all processes added up.

| Preview | Memory | CPU |
| --- | --- | --- |
| None, or the app minimised or covered | 339 MB | 1.5% |
| 720p at 30 FPS, the one it has now | 358 MB | 2.4% |
| The full 1080p60, up to 0.9.2 | 370 MB | 4.2% |

## Signaling server, 2026-12-27

Local copy of the server, rooms of 5, polling every 10 s with the WebSocket bell, no video involved.

| Connected people | Requests per second | CPU, one core | Memory |
| --- | --- | --- | --- |
| 100 | 10 | 0.2% | 82 MB |
| 200 | 20 | 0.4% | 87 MB |
| 400 | 40 | 0.7% | 88 MB |

The shared host answers 10 requests at a time, which should start to hurt near 400 to 500 people. That last number is
an estimate: only 17 people were connected at once on the real host.
