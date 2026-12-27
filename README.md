![Ghostseat](brand/cover.jpg)

# Ghostseat

Peer-to-peer screen sharing for a small group of friends. Open a room, send a 6-character code, and everyone
can stream and watch at the same time. The video goes straight from one PC to the others: no media server, no
account, nothing recorded.

It is made to sit next to a Discord call. The voice stays on Discord, and Ghostseat keeps the Discord app out
of the sound it captures, so nobody hears themselves back.

> **Beta.** A personal project, used by friends. The interface is in Brazilian Portuguese.
> What has and has not been tested for real is in [docs/verificacoes.md](docs/verificacoes.md).

## Install

**Linux** (Wayland and PipeWire):

```sh
flatpak install --user https://wycktor-dev.github.io/ghostseat/ghostseat.flatpakref
```

Without Flatpak, use the [AppImage](https://github.com/wycktor-dev/ghostseat/releases/latest/download/Ghostseat-Linux.AppImage).

**Windows 10 and 11:** [Ghostseat-Setup.exe](https://github.com/wycktor-dev/ghostseat/releases/latest/download/Ghostseat-Setup.exe).
The installer has no paid signature, so Windows warns about an unknown publisher: *More info*, then *Run anyway*.

**Only watching:** open the room link in any modern browser, phones included.

All of them update by themselves, except the browser, which is always current.

## What it does

- Rooms with a link, a short code and an optional password.
- Streams a **window** with only its own sound, or the **whole screen** with the sound of the computer, minus the Discord app.
- Several people stream at once. Each viewer picks what to watch, stream by stream.
- Camera with a private preview. The microphone is never requested.
- An always-on-top floating window that opens at the corner of the Discord window.
- Encodes on the graphics card (VA-API, NVENC, AMF, QSV) with a software fallback, and lowers the quality when the
  connection or the computer cannot keep up.

## How it works

| Part | Folder | What it is |
| --- | --- | --- |
| Signaling server | `server/` | Plain Node.js, no dependencies, no database. Creates rooms, checks passwords, relays the connection data and serves the page. **No video ever goes through it.** |
| Interface | `web/` | One interface in plain JavaScript, used by the browser and by the app. |
| App | `app/` | Electron. Shows the interface, runs the engine, updates itself. |
| Engine | `motor/` | Go, with [pion](https://github.com/pion/webrtc) and GStreamer, and parts of [Openlive](https://github.com/henriquefps/openlive)'s helper. Captures, encodes once per quality and sends a copy to each viewer. |

```mermaid
sequenceDiagram
    participant V as Viewer
    participant S as Signaling server
    participant B as Streamer (engine)
    V->>S: watch: SDP offer + ICE candidates
    S->>B: relayed on the next poll, announced by a WebSocket "bell"
    B->>S: SDP answer + ICE candidates
    S->>V: relayed
    V-->>B: ICE checks over LAN, IPv6 and IPv4 (STUN)
    B==>>V: H.264 + Opus over SRTP, directly
```

**What is a signaling server?** Two PCs that have never met cannot find each other. WebRTC needs a common place to
swap a few kilobytes of connection data first. That place is the signaling server. Once the PCs are connected, it
only keeps track of who is in the room.

### Connection

- The topology is a mesh. A connection exists only while someone is watching that stream, so closing or hiding a tile gives the upload back.
- The viewer makes the offer, which saves a round trip.
- There is no relay (TURN) by default. If both sides are behind symmetric NAT or CGNAT without IPv6, the connection fails and the app says so. A TURN server can be set on the signaling server.

### Signaling protocol

JSON over HTTPS, all `POST` under `/api/`:

| Call | What it does |
| --- | --- |
| `rooms` | Creates a room and returns the seat token, the link and the short code |
| `look` | Says if a room exists and has a password |
| `join` | Enters a room and returns a seat token |
| `sync` | The only call that repeats. Sends state and outgoing messages, returns the member list when it changed and the new messages |
| `leave`, `remove` | Leaves, or takes someone out (only who created the room) |

`GET /api/wake` is a WebSocket that carries no data. It only rings when there is news, so `sync` runs every 10 s
instead of every 0.5 to 2 s. If the host closes WebSockets, everything still works a little slower.

Rooms live in memory. Each person holds a **seat token**, encrypted by the server with AES-GCM, with everything needed
to rebuild the room. When the server restarts, the first one to come back recreates it, with the same password and the
same seats. Streams do not notice.

### Capture

- **Linux:** the ScreenCast portal for the image. For the sound, PipeWire nodes are linked one by one, after a rule judges the program and its whole process family. When in doubt, the sound stays out. KWin scripts give the position of windows. The Flatpak runs only the interface in the sandbox: the engine needs to see processes and KWin, so it runs on the host (`app/sandbox.mjs`).
- **Windows:** Windows Graphics Capture for the image and WASAPI process loopback for the sound.
- Two layers: the chosen quality and a light one (480p30, 1.2 Mbps), encoded only when someone needs it. Bandwidth estimation is pion's GCC, with a faster recovery on top.

### Updates

`app/updates.mjs` looks for a version when the app opens and every few hours, and never downloads while you are in a
room. The Flatpak repository is signed with GPG and checked by Flatpak. The other two read `update.json` from the
latest release: an Ed25519 signature covers the version, sizes and SHA-256 of the files, and the public key ships
inside the app. A file that does not match is thrown away, and the current version keeps working.

## Development

You need [Node.js](https://nodejs.org) 24, [Go](https://go.dev) 1.26 and the GStreamer development files
(Fedora: `gstreamer1-devel gstreamer1-plugins-base-devel`).

```sh
npm start                                                # signaling server on http://localhost:7800
(cd motor && go build -o bin/ghostseat-motor ./cmd/motor)
cd app && npm install && npm start                       # the app, using the server above
```

`GHOSTSEAT_SERVIDOR=https://address` makes the app use another server.

### Tests

```sh
npm test                          # server, updater and interface logic
(cd motor && go test ./...)       # engine
cd testes && npm install          # screen tests: real apps and a browser, with no window and no noise
```

| Screen test | What it covers |
| --- | --- |
| `ponta-a-ponta.mjs` | Create, join, stream, watch, and a server that dies and comes back |
| `sala.mjs`, `cliques.mjs`, `modais.mjs` | Tiles, buttons that answer over their whole area, dialogs that never resize on their own |
| `configuracoes.mjs`, `camera.mjs` | Limits, automatic reduction, camera |
| `janelinha.mjs` | Floating window beside a fake Discord, inside an invisible KWin |
| `sound-split.mjs` | Discord and the app itself stay out of the captured sound, in a private PipeWire |
| `flatpak-update.mjs`, `file-update.mjs` | Install one version, update to the next, open again |
| `esconder.mjs`, `queda.mjs`, `sincronia.mjs` | Picture after hiding, crash of the app, audio and video delay |

### Releases

Push a tag such as `v0.5.0-beta`. The [workflow](.github/workflows/release.yml) builds everything, installs it on
clean Windows and Linux machines, runs the screen tests, updates from that version to a later one, and only then
publishes. A push to the `rehearsal` branch does the same without publishing.

Repository secrets: `GHOSTSEAT_SERVIDOR` (server address placed in the app), `GHOSTSEAT_UPDATE_KEY` (Ed25519) and
`GHOSTSEAT_FLATPAK_KEY` (GPG). In a fork, create your own keys and replace `app/update-key.pub`.

## Host your own server

Any host that runs Node.js 20 or later works: shared hosting, a VPS or your own PC. There is nothing to install.

- Start command: `npm start`.
- Every option is in [.env.example](.env.example), and none is required.
- Browsers only allow cameras and direct connections on HTTPS, so put it behind a host or a reverse proxy that gives you a certificate.
- Keep the data folder outside the program folder if the host replaces everything on each deploy. The key that protects open rooms lives there.

Measured on a small shared plan, one process handles far more people than friends need: 400 connected people used less
than 1% of a core and 90 MB. The limits that matter are the host's own.

## Security and privacy

- Media is encrypted end to end by WebRTC (DTLS-SRTP). The server never sees it.
- Being direct also means that **people in the same room can see each other's IP address**, like in any peer-to-peer app.
- Room codes are random, passwords are hashed with scrypt, and wrong guesses are rate limited per person and per server.
- Nothing is recorded, and there is no telemetry. The debug log is copied only when you ask, without names, links or addresses.

## Known limits

- Discord open in a **browser tab** cannot be separated from the rest of the browser. Use the Discord app.
- Outside KDE, Wayland does not let an app place itself on top. The floating window needs to be pinned by hand.
- With no relay, some networks cannot connect. A VPN on either side is the most common reason.
- Streaming needs the app. The browser only watches and shares a camera.

## License

[AGPL-3.0](LICENSE). Credits in [CREDITOS.md](CREDITOS.md).
