# Hosting your own server

The signaling server introduces people to each other and serves the web page. No video goes through it, so any
computer is strong enough. What it needs is **an https address that everyone can reach**: browsers refuse cameras and
the app refuses servers without it.

| Where | Address | Good for |
| --- | --- | --- |
| [Your PC, temporary address](#your-pc) | Made for you, changes each time | Trying it, a single evening |
| [Your PC, own domain](#your-pc-with-a-fixed-address) | Yours, fixed | A PC that stays on |
| [VPS](#vps) | Yours, fixed | Always on, full control |
| [Shared hosting with Node.js](#shared-hosting) | Given by the host, or yours | Always on, no maintenance |

## Your PC

1. Install **Ghostseat Server**.
   - Linux: `flatpak install --user https://wycktor-dev.github.io/ghostseat/ghostseat-server.flatpakref`
   - Windows: [Ghostseat-Server-Setup.exe](https://github.com/wycktor-dev/ghostseat/releases/latest/download/Ghostseat-Server-Setup.exe)
2. Open it. The server is already running, on port 7800.
3. In **Acesso pela internet**, pick **Endereço temporário**. Send the address to your friends when the window says it is reachable, which can take some minutes. <!-- english-ok -->

The temporary address is a [Cloudflare quick tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/do-more-with-tunnels/trycloudflare/).
It works behind CGNAT and without touching the router, but Cloudflare offers it for testing, with no guarantee, and
the address changes every time the server opens. If it is not ready after twenty minutes, turn it off and on to
get another one.

Closing the window leaves the server running in the tray. It updates by itself when no room is open.

## Your PC with a fixed address

You need a domain. Then pick one of these and type the address in **Domínio próprio**. **Testar** goes out to the
internet and back to check it.

**A named Cloudflare tunnel.** Free with an account, works behind CGNAT, and no port has to be opened. Follow
[their guide](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/) and point the
public hostname to `http://localhost:7800`.

**Port forwarding and a reverse proxy.** Only without CGNAT.

1. Point the domain to your public IP. If the IP changes, use a dynamic DNS client.
2. Forward ports 80 and 443 of the router to this PC.
3. Run [Caddy](https://caddyserver.com), which gets the certificate by itself, with this `Caddyfile`:

```
ghostseat.example.com {
	reverse_proxy localhost:7800
}
```

## VPS

Any Linux. Point the domain to the IP of the VPS, and let ports 80 and 443 through its firewall.

**With Docker.** The package brings the server and [Caddy](https://caddyserver.com), which gets the certificate by itself.

```sh
curl -L https://github.com/wycktor-dev/ghostseat/releases/latest/download/Ghostseat-Server.tar.gz | tar -xz
cd ghostseat-server
echo "GHOSTSEAT_DOMAIN=ghostseat.example.com" > .env
docker compose up -d
docker compose logs server | grep admin     # the link that creates the password of the panel
```

In that link, put your domain in the place of `<address of this server>`.

Groups, the password and the key of the open rooms are in the `data` volume. To copy them out:
`docker compose cp server:/home/node/data ./backup`. The copy opens your groups to whoever has it, so keep it private.

**Without Docker,** with [Node.js](https://nodejs.org) 20 or later, installed for the whole system. The server runs without a screen and updates itself.

```sh
sudo useradd --system --create-home --home-dir /var/lib/ghostseat --shell /usr/sbin/nologin ghostseat
curl -L https://github.com/wycktor-dev/ghostseat/releases/latest/download/Ghostseat-Server.tar.gz | sudo tar -xz -C /opt
sudo tee /etc/systemd/system/ghostseat.service > /dev/null <<'S'
[Unit]
Description=Ghostseat signaling server
After=network-online.target
Wants=network-online.target

[Service]
User=ghostseat
Environment=GHOSTSEAT_DATA_DIR=/var/lib/ghostseat/data PORT=7800 HOST=127.0.0.1
ExecStart=/usr/bin/env node /opt/ghostseat-server/launch.mjs
Restart=always
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/var/lib/ghostseat

[Install]
WantedBy=multi-user.target
S
sudo systemctl enable --now ghostseat
sudo journalctl -u ghostseat | grep admin   # the link that creates the password of the panel
```

Put [Caddy](https://caddyserver.com) in front for the domain and the certificate, with the same `Caddyfile` as above.

New versions are downloaded to the data folder, checked against the project's signing key, and used as soon as no
room is open. Set `GHOSTSEAT_AUTO_UPDATE=0` to turn that off.

## Shared hosting

Works on any plan that runs Node.js apps, such as Hostinger's.

1. Fork this repository and connect the fork to the host's Node.js app, or upload the content of `Ghostseat-Server.tar.gz`.
2. Start command: `npm start`. There is nothing to build.
3. Set `GHOSTSEAT_DATA_DIR` to a folder outside the app, such as `~/.ghostseat`. Hosts replace the app folder on each update, and that folder keeps the groups, the panel's password and the key of the open rooms.
4. Set `GHOSTSEAT_ADMIN_KEY` with the value from `node scripts/admin-key.mjs https://your-address`, if the host does not show the log where the server prints the setup link.

The app checks for new versions only when it is started by `launch.mjs`. On a host that deploys from Git, update by
syncing the fork.

## The panel

At `/admin`, or in the window of Ghostseat Server. Create groups, each with a keyword and a number of seats, and turn
on the switch that asks for one. Until then, anyone with the address can create rooms.

**Baixar cópia** saves the groups, the keywords and the people with access in one file, encrypted with the password you <!-- english-ok -->
type. **Restaurar** replaces what the server has with it, also on a new server, after showing what is inside. Whoever was <!-- english-ok -->
taken out since then stays out. Without that password, nobody opens the file, not even you.

**Chave de cópia** makes a key that only downloads that copy, for a program that saves one before each update. Put the <!-- english-ok -->
file in `docs/private/copy-key.json` and run `node scripts/fetch-copy.mjs <output file>`. The copy still opens only with
the panel's password. Changing that password ends the key. Whoever finds the key cannot read the groups or change
anything, but keep it private all the same.

In the window there is no login, because whoever is at the computer already controls it. To open the panel from
elsewhere, create a password in it first.

## Using it from the app

Open the address of the server in a browser and click **Usar no aplicativo**, or type it in the app: **Alterar**, next to <!-- english-ok -->
**Servidor**, on the first screen or in **Configurações**. Room links always go to the server where the room is, whatever <!-- english-ok -->
the app is set to. The short code only works in an app set to the same server.

## When someone cannot connect

The server only introduces people. If both sides are behind CGNAT without IPv6, the video has no way through. A TURN
server solves it, at the cost of its bandwidth: set `GHOSTSEAT_TURN_URL`, `GHOSTSEAT_TURN_USER` and
`GHOSTSEAT_TURN_PASSWORD`. All options are in [.env.example](../.env.example).
