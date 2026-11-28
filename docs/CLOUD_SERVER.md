# The cloud server (DL-275, DL-285)

The live CHETANA app runs on one cloud server so the Owner, staff and AI staff can open it in any
browser, from anywhere: **https://app.chetana-residence.com**. The Mac mini keeps the test app and
a backup copy. The same server is used for the test first and then becomes the live app (owner,
28 Nov 2026).

## What runs where

| Part | Where | Reachable from the internet? |
|---|---|---|
| Screens (Caddy, `web`) | Docker, internal network | Only through Cloudflare Tunnel |
| API (`api`) | Docker, internal network + way out for ABA PayWay and Telegram | Only through the screens |
| Database (PostgreSQL 17.6) | Docker, data in the `postgres_data` volume | No. The server's own 127.0.0.1 only |
| Timed jobs (`jobs`): backups, copies to Spaces, restore test, health checks, alerts, billing | Docker, internal network + way out for Spaces and Telegram | No |
| Restore test database (`restore-test-db`) | Docker, internal network | No |
| Cloudflare Tunnel (`cloudflared`) | Docker | It calls out to Cloudflare; nothing calls in |
| Passwords, sign-in code key, backup key, tunnel token, Spaces key, alert bot | `/etc/prm` on the server, root or the jobs only | No. Never in the repository |
| Staff files, inspection photos, backups | `/var/lib/prm` on the server | No |
| Backup copies | DigitalOcean Spaces, Singapore (sealed: unreadable without the backup key) | Only with the Spaces key |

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
5. **Make the backup storage** at DigitalOcean: Spaces Object Storage, Create a bucket, region
   Singapore (SGP1), a name such as `chetana-backups-2026` (lower-case letters, digits and
   hyphens). Then Spaces Object Storage, Access Keys, Create Access Key, limited to that bucket,
   permission Read/Write/Delete. Keep the page open: the secret key is shown only once. About
   $5 a month.
6. **Make the alert bot** in Telegram: open @BotFather, send `/newbot`, name it for example
   "CHETANA alerts". Use a new bot only for alerts, not one of the four app bots.

## Set up the server (once)

The repository copy goes to `/opt/prm/app` on the server (copied from the Mac mini). Then, on the
server:

```sh
sudo sh /opt/prm/app/deploy/cloud/server-setup.sh app.chetana-residence.com
```

It installs the security updates, Docker and the firewall, makes the passwords, the sign-in code
key and the backup key, asks once for the tunnel token (typed, not shown), then builds and starts
everything. It is safe to run again: it never replaces a password, a key or any data.

Then the backup copies and your alerts:

```sh
sudo sh /opt/prm/app/deploy/cloud/jobs-setup.sh
```

It asks for the bucket name, the access key and the secret key (not shown), and makes one small
test copy. It asks for the alert bot's token (not shown); you send the bot a message from your
phone, it finds your chat by itself and sends you a test message. Last, it offers to show the
backup key once: save it in your password manager as "CHETANA backup key".

Check: `sudo sh /opt/prm/app/deploy/cloud/compose.sh ps` shows `postgres`, `api`, `web` and
`restore-test-db` as healthy, and `cloudflared` and `jobs` running. Then
https://app.chetana-residence.com shows the sign-in page.

## Go-live: the first Owner account

On go-live day (clean start: an empty database, nothing moved from the Mac):

```sh
sudo sh /opt/prm/app/deploy/cloud/owner-setup.sh
```

It makes the first Owner account with a password (15 to 128 characters), the 6-digit sign-in
code in Google Authenticator and the recovery codes, the same way as the Mac installer. If it
stops, nothing is saved. Then it sets up the Property ("CHETANA Residence") and its billing
helper, so billing runs and late charges start by themselves.
Everything else (staff accounts, buildings, settings) is done in the app.

Every account on the cloud needs the 6-digit sign-in code, Staff too (DL-276). A new staff
member changes the one-time password at the first sign-in and then sets up the code.

## Backups and alerts (DL-285)

- A backup every hour on the server: kept 2 days hourly, 30 days daily, 12 months monthly.
- A copy to Spaces every night at 21:30, kept 30 days, and every Sunday at 22:00, kept 12 months.
- A restore test by itself on the 1st of each month at 03:00, into a separate test database that
  is removed afterwards. The live database is never touched.
- The health check every 5 minutes. When something is wrong (no recent backup, a failed copy, the
  database or the app not answering, low disk), you get a Telegram message from the alert bot,
  again every 12 hours while it lasts, and once when it is fixed.
- Settings, Health in the app shows the last backup, copies and restore test.

## Never do this

- Never delete `/etc/prm/key/totp_protection_key`: every sign-in code stops working.
- Never delete `/etc/prm/jobs-secrets/prm_production_backup_encryption_key`: the backups and the
  copies in Spaces can no longer be opened.
- Never run `compose.sh down -v`: `-v` deletes the database.
- Never copy anything from `/etc/prm` into a message, a file in the repository or a screenshot.
  The backup key goes only into your password manager.

## Still to come (later steps of the same plan)

- Step 3b (DL-286): the Telegram bots and the AI staff on the server, and the Mac mini's own copy
  of the backups from Spaces.
- Step 4: the "Update cloud" button in GitHub that only the Owner approves (backup first, old
  version kept if the new one fails), and SSH through Cloudflare.
