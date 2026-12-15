# Homestream

Your own debrid for Stremio. A small server at home downloads the torrent, and your TV only plays a plain video stream from it. No buffering from a weak TV, no debrid subscription.

- Sources come from Torrentio, in Torrentio's own order.
- TorrServer downloads on your server, into a disk buffer that clears itself.
- A panel shows what is playing, whether it keeps up, what came in and went out, and your history.
- Everything is set up in the panel: no config files.

![The panel with nothing playing yet](docs/panel.jpg)

![Settings, Storage](docs/settings.jpg)

## How it works

1. Stremio asks Homestream for a film's sources. Homestream gets them from Torrentio and returns them in Torrentio's order.
2. You pick one. Stremio is sent to TorrServer on your server, which starts the torrent and downloads ahead of the player.
3. The TV plays a plain video stream over your home network. It never touches the torrent.

The server does the heavy work, so a modest TV or streaming stick plays 4K as long as the swarm is fast enough.

## Install

On the machine that will be the server (Linux, macOS or Windows with Docker):

```sh
curl -fsSL https://raw.githubusercontent.com/ulaskavuncuoglu/homestream/main/install.sh | sh
```

The script installs Docker if it is missing (Linux), starts everything and prints the panel's address, such as `http://192.168.1.50:7000`. Open it, and the panel asks four questions, then installs the addon in Stremio:

1. A password for the panel.
2. Torrentio settings (optional): languages, qualities.
3. How much disk the buffer may use.
4. How Stremio reaches the server (below).

Run the same command again to update to the latest release. Settings and history stay. The panel shows when a new release is out, in Settings, System.

Without the script: download `compose.yaml`, set `HOST_IP` to the server's home address in a `.env` file next to it, and run `docker compose up -d`.

## How Stremio reaches it

Stremio only installs addons from `https://` addresses. Pick one in the panel:

- **Home network** (default, nothing to set up). The server gets an address like `https://192-168-1-50.local-ip.medicmobile.org:7443` that points to its home IP and has a valid certificate from [local-ip.medicmobile.org](https://local-ip.medicmobile.org). That certificate's key is public by design, so it does not protect traffic on your network; it only satisfies Stremio. Away from home, it works through Tailscale or another VPN to your home.
- **Cloudflare Tunnel**: paste a tunnel token, and the server runs the tunnel itself. In the tunnel, add a public hostname with the service `http://localhost:7000`.
- **Your own address**: if you already run a reverse proxy (Caddy, Nginx Proxy Manager, Traefik, Dokploy), point it at port 7000 and enter its address.

In Settings, Connection, **Save and test** asks for the addon the way Stremio will and says which step fails.

The video itself always comes straight from the server over your home network (TorrServer on port 8090), never through a tunnel.

## Ports

| Port | What |
| --- | --- |
| 7000 | Panel and addon |
| 7443 | Addon over HTTPS on the home network |
| 8090 | TorrServer, the video the TV plays |

Change them with `APP_PORT`, `HTTPS_PORT` and `TS_PORT` in `.env`.

## Security

- The panel needs a password. It is open only from the home network and Tailscale unless you turn that off in Settings, Security. On Docker Desktop (macOS, Windows) the server cannot see where a visitor comes from, so there the password is the only lock: do not forward the panel's port to the internet.
- The addon lives at a secret path. Settings, Security makes a new one if it leaks.
- TorrServer on port 8090 has no password, like most home media servers. Do not forward it to the internet.

## When something goes wrong

- **Stremio does not add the addon.** Open Settings, Connection and press Save and test. It names the step that fails. On the home network option, the phone or TV must be on the same network as the server.
- **The film list shows, but the TV does not play.** The TV fetches the video from the server on port 8090. Check that the TV is on the same network and that no firewall on the server blocks 8090.
- **It plays, then stops to buffer.** The panel shows whether the download keeps up with the film. Pick a smaller release, or raise Connections in Settings, Network. Releases with more seeders start faster.
- **Something else.** Settings, System lists the last problems the server saw.

## Back up, move or remove

Settings and history live in the Docker volume `homestream_app-data`. To save a copy, run this in the install folder (`~/homestream`):

```sh
docker run --rm -v homestream_app-data:/data -v "$PWD":/backup alpine tar czf /backup/homestream-data.tgz -C /data .
```

Settings, History also downloads your history as a JSON file.

To remove Homestream with its settings, history and buffer:

```sh
cd ~/homestream && docker compose down -v && cd && rm -rf ~/homestream
```

## Requirements

A machine that stays on, with Docker, and free disk for the buffer: 20 GB covers a 4K film. Homestream itself is a small Node app. The image is built for amd64 and arm64.

## Development

```sh
node test.js           # silent means it passed
docker compose up -d --build
```

No packages: Node 22 and the standard library. The panel is plain HTML, CSS and JavaScript in `panel/`.

Every push to `main` runs the tests and publishes `ghcr.io/ulaskavuncuoglu/homestream:edge`. A release tag such as `v0.2.0` publishes that version and `latest`, which is what installs pull (`.github/workflows/image.yml`). Raise `VERSION` in `server.js` before tagging.

## Thanks

Homestream stands on [TorrServer](https://github.com/YouROK/TorrServer), which does the downloading, [Torrentio](https://torrentio.strem.fun) for sources, and [Stremio](https://www.stremio.com). It is not affiliated with any of them. The home network certificate comes from [local-ip.medicmobile.org](https://local-ip.medicmobile.org).

## Legal

Homestream does not host, index or link to any content. It plays what the addons you choose return. You are responsible for what you stream and for following the law where you live.

## License

MIT, see `LICENSE`. The panel uses the Geist font (SIL Open Font License, `panel/OFL-geist.txt`).
