<div align="center">

<img src="brand/cover.jpg" alt="Ghostseat" width="640">

<h3>Share your screen with friends, straight from one PC to the others</h3>

<p>No media server, no account, nothing recorded. Made to sit next to a Discord call.</p>

<p>
<a href="https://github.com/wycktor-dev/ghostseat/releases/latest"><img src="https://img.shields.io/github/v/release/wycktor-dev/ghostseat?include_prereleases&label=version&color=6a57ee" alt="Version"></a>
<a href="https://github.com/wycktor-dev/ghostseat/actions/workflows/tests.yml"><img src="https://img.shields.io/github/actions/workflow/status/wycktor-dev/ghostseat/tests.yml?branch=main&label=tests" alt="Tests"></a>
<img src="https://img.shields.io/badge/Windows%20%7C%20Linux%20%7C%20browser-1b1f2a" alt="Windows, Linux and browser">
<a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-1b1f2a" alt="License AGPL-3.0"></a>
</p>

<p>
<a href="#install">Install</a> · <a href="#what-it-does">What it does</a> · <a href="#host-your-own-server">Host your own server</a> · <a href="https://github.com/wycktor-dev/ghostseat/releases">Releases</a> · <a href="https://github.com/wycktor-dev/ghostseat/issues">Report a problem</a>
</p>

<p>
<a href="https://buymeacoffee.com/wycktor"><img src="https://img.shields.io/badge/Buy%20Me%20a%20Coffee-ffdd00?style=for-the-badge&logo=buymeacoffee&logoColor=black" alt="Buy Me a Coffee"></a>
<a href="https://livepix.gg/wycktor"><img src="https://img.shields.io/badge/Tip%20with%20Pix-00d4b0?style=for-the-badge&logo=pix&logoColor=white" alt="Tip with Pix"></a>
</p>

<p><b>English</b> · <a href="README.pt-BR.md">Português</a></p>

</div>

---

Peer-to-peer screen sharing for a small group of friends. Open a room, send a 6-character code, and everyone
can stream and watch at the same time. The video goes straight from one PC to the others: no media server, no
account, nothing recorded.

It is made to sit next to a Discord call. The voice stays on Discord, and Ghostseat keeps the Discord app out
of the sound it captures, so nobody hears themselves back.

> **Beta.** A personal project, used by friends. The interface is in Brazilian Portuguese.
> What has and has not been tested for real is in [docs/testing.md](docs/testing.md).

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
- Encodes on the graphics card (VA-API, NVENC, AMF, QSV) with a software fallback. When the computer or a
  connection cannot keep up, the app warns and leaves the choice to the person.

## Start here

1. Install the app on the computer that will stream.
2. Click **Alterar** (change), next to **Servidor** (server), and paste the address of yours. The app comes set to the author's server, which is closed to friends and asks for a keyword.
3. Click **Criar sala** (create room), send the link, and click **Transmitir** (stream).

Without a server? Ghostseat Server makes one on your PC in a few clicks: [host for 5 friends](docs/examples.md#host-for-5-friends-on-my-pc-for-one-evening).

| Guide | What is in it |
| --- | --- |
| [Using the app](docs/using.md) | Rooms, streaming, watching, bitrate and upload, settings |
| [Host a server](docs/hosting.md) | On your PC, with a domain, on a VPS or on shared hosting. Groups, limits, copies, and setting up the apps |
| [Examples](docs/examples.md) | From start to end: one evening with friends, a server always on, a game, helping someone, the phone |
| [Common problems](docs/troubleshooting.md) | What each message means and what to do |
| [How it works](docs/architecture.md) | The parts, the connection, the protocol and the reasons |
| [Development](docs/development.md) | Building, tests and releases |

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

## Support the project

Ghostseat is free, with no ads and nothing held back. If it is useful to you, you can send a tip:
[Buy Me a Coffee](https://buymeacoffee.com/wycktor) from anywhere, or [Pix](https://livepix.gg/wycktor) from Brazil.

## License

[AGPL-3.0](LICENSE). Credits in [CREDITS.md](CREDITS.md).
