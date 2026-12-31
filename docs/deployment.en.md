# Deployment & Upgrade Guide

[Back to README](../README.en.md) · [简体中文](deployment.md) · **English**

[Docker & Guided Setup](#docker--guided-setup) · [Sign-In & Networking](#sign-in--networking) · [One-Click Upgrade](#one-click-upgrade) · [Advanced & Manual Setup](#advanced--manual-setup) · [Run Without Docker](#run-without-docker)

> [!NOTE]
> **v0.1.0 uses ledger format 3** and requires fresh data and backup directories. It cannot upgrade development builds—keep old volumes, snapshots, and keys separately. SlowBooks refuses to open older ledgers, and the offline sign-in migration tool works only within the same ledger format.

## Docker & Guided Setup

Run the wizard in Bash on Linux, macOS, or WSL 2. It reuses any working Docker setup and asks before installing missing open-source tools. **It never installs Docker Desktop, and you do not need Node.js on the host.**

### Platform support

| Environment | What the wizard does |
| --- | --- |
| [Ubuntu](https://docs.docker.com/engine/install/ubuntu/) / [Debian](https://docs.docker.com/engine/install/debian/) | Uses APT on a systemd host. Adds Docker's official repository as needed, installs Docker Engine, Compose, and Buildx, starts the service, and enables it at boot. |
| [Fedora](https://docs.docker.com/engine/install/fedora/) / [CentOS Stream](https://docs.docker.com/engine/install/centos/) / [RHEL](https://docs.docker.com/engine/install/rhel/) | Uses DNF and Docker's official repository on a systemd host. |
| macOS | New installs require [Homebrew](https://brew.sh/). Installs [Colima](https://formulae.brew.sh/formula/colima), Docker CLI, Compose, and Buildx as needed, reuses existing plugins, and asks before linking missing ones in your Docker config directory. |
| WSL 2 | Reuses working Docker integration. If Docker Desktop is detected, start it in Windows and check WSL integration. On a supported distro without a runtime, [enable systemd](https://learn.microsoft.com/en-us/windows/wsl/systemd) to use the Linux flow. |

### Contexts, engines & permissions

- **Remembering your engine**: On first run, setup lists the active context and other local Unix socket contexts. After a successful deployment, it records the chosen environment name and engine ID (if available) in `.slowbooks-docker` inside the install folder without changing your global Docker context (canceling or failing keeps the prior record). Reruns and upgrades let you press Enter to confirm.
- **Separate volumes per engine**: If the recorded environment is missing or its engine ID changes, setup asks for explicit confirmation. Before restarting or upgrading a remembered installation, it also checks for the original ledger volume and stops if missing. Setting `DOCKER_HOST` or `DOCKER_CONTEXT` limits choices to that target and never stores addresses or credentials. For manual commands, follow the printed prefix (for example, `docker --context colima compose ps`).
- **Stopped engines**: Press `s` when prompted to open the startup menu, or start the engine manually and press Enter to retry. Setup recognizes Docker Desktop, OrbStack, Rancher Desktop, Colima, Podman, and Lima—a failed launch never installs a second engine. Compatible engines still need Docker CLI, a working Docker API, Compose, and Buildx (for Podman or containerd setups, configure a compatible endpoint and verify build/run support first). Starting an app can change the active context, so double-check the displayed target.
- **Linux permissions**: Use root or a user with `sudo`. When the local socket is inaccessible, setup offers session-only `sudo docker` and **never** adds users to the [privileged `docker` group](https://docs.docker.com/engine/install/linux-postinstall/), relaxes socket permissions, or forces package removal. For other platforms or package conflicts, verify `docker info`, `docker compose version`, and `docker buildx version`, then retry.
- **Without `curl`**: Download `install.sh` from the [v0.1.0 release page](https://github.com/kexuejia911/slowbooks/releases/tag/v0.1.0) with a browser or `wget`, then run `bash install.sh`. The installer can install missing `curl`, `unzip`, and SHA-256 tools before fetching and verifying the chosen ZIP, extracting into `slowbooks/` without overwriting an existing folder.
- **Cost note**: The open-source runtime needs no Docker Desktop subscription. To avoid domains or cloud services, choose username/password, `localhost`, and local snapshots. Hosting, domains, and optional off-site storage may incur costs.

## Sign-In & Networking

### Cloudflare Access (default)

1. In Cloudflare Zero Trust, create a **Self-hosted** application covering the entire hostname (including `/api/*`), allow only your email, and enable edge HTTP-to-HTTPS redirects.
2. Have your team address (such as `https://myteam.cloudflareaccess.com`, entered separately from your site hostname), Application Audience (**AUD**) Tag, and email ready.
3. Keep **RS256** signing enabled. The origin [validates the Access JWT](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/) and requires outbound access to your team's JWKS endpoint.

Choose one ingress (the wizard starts the matching container; manage DNS and Access policies in Cloudflare):

- **Cloudflare Tunnel (default, no inbound ports)**
  - Create or select a remotely managed tunnel and route your public hostname to HTTP `127.0.0.1:3000`, preserving the original `Host` header.
  - Paste **only the [tunnel token](https://developers.cloudflare.com/tunnel/reference/run-parameters/)** at the hidden prompt (not the full install command). Setup stores it privately in `.env.tunnel` for `cloudflared` only.
  - Keep `.env.tunnel` private. If leaked, rotate the token in Cloudflare, update the file, and recreate the connector.
- **Caddy automatic HTTPS**
  - Proxy the DNS record to your server and set Cloudflare SSL/TLS to **Full (strict)**.
  - Certificate authorities must reach `/.well-known/acme-challenge/*` over HTTP. If Access, redirects, or WAF rules block validation, exempt only that path while keeping the app and API protected. Use Tunnel if you cannot allow ACME challenges.

### Username and password

- SlowBooks verifies the username and password itself. Entering a domain starts Caddy automatically; only the literal hostname `localhost` enables HTTP (`http://localhost:3000` by default).
- For local HTTP, use your chosen port and the `localhost` hostname (not an IP address), and never forward this port publicly. Names such as `localhost.example.com` still require HTTPS.
- Passwords are piped via standard input to generate a salted `scrypt` hash. Domain deployments always set `Secure` cookies.
- Sessions expire after 12 hours in memory, and restarts sign everyone out. Signing out clears the ledger in other tabs on the same site. To reset a password, regenerate the hash and recreate the container while **keeping the original ledger key**.

### Certificates & networking model

- **Caddy certificates**: Verify A/AAAA records, port forwarding, and firewall rules—TCP 80 and 443 must be free and reachable. [Caddy obtains and renews certificates automatically](https://caddyserver.com/docs/automatic-https/) (port 80 handles validation and HTTPS redirects). Preserve `caddy_data` and `caddy_config` volumes. Initial issuance can take a moment; inspect `docker compose -p slowbooks logs --tail=50 caddy` on failure. Setup never falls back to HTTP.
- **Single-host loopback**: With a domain, the proxy shares the app's network namespace and connects over loopback `127.0.0.1:3000`, leaving the app port unpublished on the host. The origin validates hostname, original scheme, and request origin. This assumes a trusted single host; protect the origin link separately across hosts.
- **Verify in a browser**: A connected tunnel does not prove your hostname route or email policy is right—always test by signing in.

## One-Click Upgrade

From the **parent folder** of a running installation, run the following command (or choose option **5** in `bash slowbooks/deploy.sh`):

```sh
bash slowbooks/deploy.sh --upgrade --lang=en
```

### Eligibility

- Applies only to wizard installations from release ZIPs containing `release.txt` (source checkouts and custom installs stay untouched).
- Checks [GitHub's latest release](https://docs.github.com/en/repositories/releasing-projects-on-github/linking-to-releases), shows current and target versions, and asks once to confirm. Only newer stable releases with the same sign-in method and ledger format qualify—no downgrades or format conversions.

### Preparation & safety flow

1. Pause bookkeeping and take a separate offline backup. Ensure the parent folder is writable with space for both versions and a full ledger copy.
2. Setup verifies the ZIP against the release SHA-256 manifest, pins current images, and builds the new image before stopping the service.
3. The old image verifies the stopped ledger, and the new image verifies a copy. Your Compose project, volumes, `.env`, and Tunnel config are preserved.
4. After startup, setup verifies health and ingress. If switching fails, it attempts to restart the previous version on the same volumes.

> [!WARNING]
> **Keep the printed private `.slowbooks-upgrade.*` directory secure.** It holds `previous/`, the original config, and an encrypted `ledger.sqlite` copy.
> - **If automatic rollback fails**: Stop the new instance, keep both directories and all volumes, and rebuild from `previous/` with its saved settings (restore the ledger copy only if you need to revert data).
> - **After a successful upgrade**: Return to the displayed installation path before running management commands.

## Advanced & Manual Setup

### Manual downloads

Each edition builds an independent image containing only its own authentication code (the Access image excludes the password login page). Changing an existing ledger's sign-in method requires [offline migration](backup.en.md#change-sign-in-method), not environment variables.

- Cloudflare Access: [slowbooks-0.1.0-cloudflare.zip](https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/slowbooks-0.1.0-cloudflare.zip) (builds `slowbooks:cloudflare`)
- Username and password: [slowbooks-0.1.0-local.zip](https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/slowbooks-0.1.0-local.zip) (builds `slowbooks:local`)

Options:
- **With `install.sh`**: Place the ZIP next to `install.sh` from the same release and run `bash install.sh`—it verifies and uses the local ZIP first.
- **Extract directly**: Verify against [SHA256SUMS](https://github.com/kexuejia911/slowbooks/releases/download/v0.1.0/SHA256SUMS), extract, and run `bash deploy.sh` inside the folder (skips sign-in selection).
- **From source**: Run `bash deploy.sh` in the repository root and choose your sign-in method.

### Manual configuration & startup

Run all commands below inside the installation folder.

> [!IMPORTANT]
> If volumes already exist but `.env` is missing, **restore your original `.env`**—do not delete volumes or generate a replacement key. Copy an example only on a fresh setup (both ZIPs use `.env.example`; password sign-in from source uses `.env.local.example`).

1. **Create `.env` and generate the ledger encryption key**:

```sh
cp .env.example .env
chmod 600 .env
openssl rand -base64 32
```

Set `LEDGER_ENCRYPTION_KEY` to the output and store it separately from passwords and your off-site backup key.

2. **Set hostname and ingress** (use `:` between Compose files on macOS/Linux/WSL; for password sign-in from source, replace the first `compose.yaml` with `compose.local.yaml`; keep project name `slowbooks` to reuse volumes, or use a distinct name per ledger):

| `SLOWBOOKS_INGRESS` | `COMPOSE_FILE` | Additional settings |
| --- | --- | --- |
| `tunnel` | `compose.yaml:compose.tunnel.yaml` | Access only; create `chmod 600` `.env.tunnel` with one line `TUNNEL_TOKEN=your-token` |
| `caddy` | `compose.yaml:compose.caddy.yaml` | Either edition; set `SLOWBOOKS_DOMAIN` to your domain |
| `localhost` | `compose.yaml:compose.localhost.yaml` | Password edition only; `SLOWBOOKS_DOMAIN=localhost`, `SLOWBOOKS_PORT` 1024–65535 |

3. **Set sign-in settings**:
   - **Cloudflare Access**: Set `CF_TEAM_DOMAIN`, `CF_AUD`, and `CF_EMAIL`.
   - **Username and password**: Set `LOCAL_USERNAME` and `LOCAL_PASSWORD_HASH`. Generate the hash in Bash or Zsh and paste the full output line (keep plaintext passwords out of files and command arguments):

```sh
printf 'Password: '
read -rs slowbooks_password
printf '\n'
printf '%s' "$slowbooks_password" | docker run --rm -i --network none node:24.24.0-alpine node --input-type=module-typescript -e "$(<editions/local/password.ts)"
unset slowbooks_password
```

4. **Build and start**:

```sh
docker compose -p slowbooks up -d --build --wait
docker compose -p slowbooks logs --tail=30 slowbooks
```

## Run Without Docker

> [!IMPORTANT]
> **Use a stable Node.js 24.x (≥ 24.24.0) or 26.x (≥ 26.15.1) release.** Earlier 26.x versions are affected by a [critical JSON.parse vulnerability](https://nodejs.org/en/blog/vulnerability/december-2026-json-parse-vulnerability), and older versions may crash when reloading a ledger after a failed write. SlowBooks checks the Node version before opening a ledger—run `node -v` first.

- Both Docker images use `node:24.24.0-alpine` and require network access on first build to pull Alpine security updates.
- **Direct startup**: Release ZIPs include runtime dependencies. Configure `.env` and run `npm start`. To hash a password locally, replace the Docker command above with `node editions/local/password.ts`.
- **Listen address & data directory**: Listens on `127.0.0.1` at `SLOWBOOKS_PORT` (default `3000`). Ledger defaults to `data/slowbooks.sqlite`; override with `DATA_DIR`.
- **Reverse proxy**: Starting Node alone does not start a proxy. For domain deployments, run your chosen proxy on the same host, preserve `Host`, forward the real `X-Forwarded-Proto: https`, and **keep the origin port private**.
