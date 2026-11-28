# The cloud server (DL-275)

The live CHETANA app runs on one cloud server so the Owner, staff and AI staff can open it in any
browser, from anywhere: **https://app.chetana-residence.com**. The Mac mini keeps the test app and
a backup copy.

## What runs where

| Part | Where | Reachable from the internet? |
|---|---|---|
| Screens (Caddy, `web`) | Docker, internal network | Only through Cloudflare Tunnel |
| API (`api`) | Docker, internal network + way out for ABA PayWay and Telegram | Only through the screens |
| Database (PostgreSQL 17.6) | Docker, data in the `postgres_data` volume | No. The server's own 127.0.0.1 only |
| Cloudflare Tunnel (`cloudflared`) | Docker | It calls out to Cloudflare; nothing calls in |
| Passwords, sign-in code key, tunnel token | `/etc/prm` on the server, root only | No. Never in the repository |
| Staff files and inspection photos | `/var/lib/prm` on the server | No |

The firewall refuses every incoming connection except SSH. SSH is closed too once SSH through
Cloudflare works (step 4 of the plan).

## One-time jobs for the Owner (before the server is built)

1. **Buy the domain** `chetana-residence.com` at Cloudflare (Domain Registration).
2. **Make the tunnel** in Cloudflare: Zero Trust, Networks, Tunnels, Create a tunnel, type
   "Cloudflared", name `chetana`. Copy the long token it shows; it is typed once on the server.
3. **Add the address** on the tunnel's Public Hostname tab: subdomain `app`, domain
   `chetana-residence.com`, service type `HTTP`, URL `web:8080`.
4. **Make the server** at DigitalOcean: Singapore, Ubuntu 24.04 LTS, 4 GB, weekly backups on,
   your SSH key. Set a billing alert at $50.

## Set up the server (once)

The repository copy goes to `/opt/prm/app` on the server (copied from the Mac mini; the
repository is private). Then, on the server:

```sh
sudo sh /opt/prm/app/deploy/cloud/server-setup.sh app.chetana-residence.com
```

It installs the security updates, Docker and the firewall, makes the passwords and the sign-in
code key, asks once for the tunnel token (typed, not shown), then builds and starts everything.
It is safe to run again: it never replaces a password, the key or any data.

Check: `sudo sh /opt/prm/app/deploy/cloud/compose.sh ps` shows `postgres`, `api` and `web` as
healthy and `cloudflared` running. Then https://app.chetana-residence.com shows the sign-in page.

## Go-live: the first Owner account

On go-live day (clean start: an empty database, nothing moved from the Mac):

```sh
sudo sh /opt/prm/app/deploy/cloud/owner-setup.sh
```

It makes the first Owner account with a password (15 to 128 characters), the 6-digit sign-in
code in Google Authenticator and the recovery codes, the same way as the Mac installer. If it
stops, nothing is saved.
Everything else (staff accounts, buildings, settings) is done in the app.

Every account on the cloud needs the 6-digit sign-in code, Staff too (DL-276). A new staff
member changes the one-time password at the first sign-in and then sets up the code.

## Never do this

- Never delete `/etc/prm/key/totp_protection_key`: every sign-in code stops working.
- Never run `compose.sh down -v`: `-v` deletes the database.
- Never copy anything from `/etc/prm` into a message, a file in the repository or a screenshot.

## Still to come (later steps of the same plan)

- Step 3: nightly backup copies to DigitalOcean Spaces and to the Mac mini; the backup, check,
  Telegram (with the AI Manager) and billing jobs on the server; health alerts to the Owner only.
- Step 4: the "Update cloud" button in GitHub that only the Owner approves (backup first, old
  version kept if the new one fails), and SSH through Cloudflare.
