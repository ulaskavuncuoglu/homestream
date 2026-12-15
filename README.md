# Homestream

Your own debrid for Stremio. A small server at home downloads the torrent, and your TV only plays a plain video stream from it. No buffering from a weak TV, no debrid subscription.

- Sources come from Torrentio, in Torrentio's own order.
- TorrServer downloads on your server, into a disk buffer that clears itself.
- A panel shows what is playing, whether it keeps up, what came in and went out, and your history.
- Everything is set up in the panel: no config files.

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

The panel's **Test** button asks for the addon the way Stremio will and says which step fails.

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

## Development

```sh
node test.js           # silent means it passed
docker compose up -d --build
```

No packages: Node 22 and the standard library. The panel is plain HTML, CSS and JavaScript in `panel/`.

Every push to `main` runs the tests and publishes `ghcr.io/ulaskavuncuoglu/homestream:edge`. A release tag such as `v0.2.0` publishes that version and `latest`, which is what installs pull (`.github/workflows/image.yml`). Raise `VERSION` in `server.js` before tagging.

## Legal

Homestream does not host, index or link to any content. It plays what the addons you choose return. You are responsible for what you stream and for following the law where you live.

## License

MIT, see `LICENSE`. The panel uses the Geist font (SIL Open Font License, `panel/OFL-geist.txt`).
