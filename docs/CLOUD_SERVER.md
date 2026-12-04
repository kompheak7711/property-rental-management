# The cloud server (DL-275, DL-285, DL-286, DL-287)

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
| Timed jobs (`jobs`): backups, copies to Spaces, restore test, health checks, alerts, billing, and the Telegram bots with the AI staff once they are moved here | Docker, internal network + way out for Spaces, Telegram, the relay and the Claude API | No |
| Restore test database (`restore-test-db`) | Docker, internal network | No |
| Cloudflare Tunnel (`cloudflared`) | Docker | It calls out to Cloudflare; nothing calls in |
| Passwords, sign-in code key, backup key, tunnel token, Spaces key, alert bot, bot tokens, relay keys, Claude key | `/etc/prm` on the server, root or the jobs only | No. Never in the repository |
| Staff files, inspection photos, Telegram photos, backups | `/var/lib/prm` on the server | No |
| Backup copies | DigitalOcean Spaces, Singapore (sealed: unreadable without the backup key) | Only with the Spaces key |
| The Mac's copy of the backup copies | `.local/cloud-backups` on the Mac mini (still sealed) | No |

The firewall refuses every incoming connection except SSH. The public SSH door is closed too once
SSH through Cloudflare works (`close-ssh.sh`, DL-287); then SSH works only through Cloudflare
Access.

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
7. **Make a second Spaces key for the Mac**: Spaces Object Storage, Access Keys, Create Access
   Key, name "Mac mini", limited to the same bucket, permission **Read** only. The Mac uses it to
   keep its own copy; it cannot change or delete anything in Spaces.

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

## Move the Telegram bots and the AI staff to the server (DL-286)

The four bots (and the AI staff who answer in them) answer from one place at a time. Until you
move them, they answer from the Mac test app. When the server should answer:

1. In Cloudflare: My Profile, API Tokens, Create Token, Create Custom Token. Name it
   `chetana-server`, add the permission **Account, Workers Scripts, Edit**, pick your account,
   then Continue and Create. Keep the page open.
2. On the server:

   ```sh
   sudo sh /opt/prm/app/deploy/cloud/telegram-setup.sh
   ```

   Type `move`. It makes the server's own keys, asks for the four bot tokens and the Claude API
   key (not shown; Return keeps what is set), and then for the Cloudflare token (not shown, not
   saved). It finds the relay, checks that each bot already sends its messages there, gives the
   relay the server's keys, and restarts the timed jobs.
3. Send the word `ping` to each bot in Telegram. Within 3 minutes each one answers.
4. Delete the `chetana-server` token in Cloudflare. It is needed again only for a new move.

The Mac test app's bots stop by themselves (the relay refuses the Mac's key). To bring the bots
back to the Mac, double-click "Set up Telegram test.command" on the Mac. A message that was
waiting in the relay at the moment of a move may be lost; the health page then shows a warning
for 7 days.

## The Mac's own copy of the backups (DL-286)

On the Mac mini, double-click **Copy cloud backups.command** once. It asks for the bucket name
and the Mac's read-only key from step 7 (the secret is not shown), copies the backups now, and
then copies them again every night at 23:00 while the Mac is on. The copies are in
`.local/cloud-backups` (daily kept 30 days, weekly kept 12 months), still sealed: they open only
with the backup key from your password manager. The log is `.local/cloud-backup-copy.log`.

## Backups and alerts (DL-285)

- A backup every hour on the server: kept 2 days hourly, 30 days daily, 12 months monthly.
- A copy to Spaces every night at 21:30, kept 30 days, and every Sunday at 22:00, kept 12 months.
- A restore test by itself on the 1st of each month at 03:00, into a separate test database that
  is removed afterwards. The live database is never touched.
- The health check every 5 minutes. When something is wrong (no recent backup, a failed copy, the
  database or the app not answering, low disk), you get a Telegram message from the alert bot,
  again every 12 hours while it lasts, and once when it is fixed.
- If the whole server stops, the check above cannot run. The Telegram relay (on Cloudflare) then
  tells you instead: after 10 minutes with no messages collected, a message from the alert bot,
  again every 12 hours, and one when the server is back (DL-294). Messages wait safely in the
  relay for 7 days; people hear that the system is down for a short time, and "We are back" when
  it collects again.
- Settings, Health in the app shows the last backup, copies and restore test.

## The Update cloud button (DL-287)

Only you decide when a new version goes on the cloud:

1. You say "update the cloud" in this project.
2. Claude starts "Update cloud" in GitHub. It takes only a version that is merged and passed all
   its checks.
3. GitHub asks you to approve. In the GitHub app: the run, Review deployments, tick `cloud`,
   Approve and deploy.
4. The server makes a backup, builds the new version next to the running one, and starts it (the
   app is away for about 2 minutes).
5. The server checks itself. If the new version does not answer, the old version runs again and
   you get an alert from the alert bot.
6. Claude tells you the result.

### Set it up once

In GitHub (the repository's Settings):

1. **General, Default branch:** tap the switch button, pick `implementation/foundation`, Update,
   and confirm. (GitHub shows the button only for workflows on the default branch, which is
   still the empty first version.)
2. **Environments, New environment:** name `cloud`. Tick **Required reviewers** and add
   yourself (`kompheak7711`). Under **Deployment branches and tags** pick **Selected branches and
   tags**, add `implementation/foundation`, and save.

In Cloudflare (Zero Trust):

3. **Access, Service auth, Service Tokens, Create Service Token:** name `github-update`,
   duration Non-expiring. Keep the page open: the Client Secret is shown only once.
4. **Access, Applications, Add an application, Self-hosted:** name `CHETANA server SSH`,
   address `ssh.chetana-residence.com`. Two policies: `Owner` with action **Allow** and your
   email address, and `GitHub update` with action **Service Auth** and the service token
   `github-update`. Save.
5. **Networks, Tunnels, `chetana`, Public Hostname, Add:** subdomain `ssh`, domain
   `chetana-residence.com`, service type **SSH**, URL `172.31.255.1:22`. Do this after step 4,
   so the address is never open without Access.

On the server:

6. Run:

   ```sh
   sudo sh /opt/prm/app/deploy/cloud/update-setup.sh
   ```

   Press Return for the SSH address, then paste the Client ID and the Client Secret (not shown).
   It shows one long line.
7. In GitHub: Settings, Environments, `cloud`, **Add environment secret**: name
   `CLOUD_UPDATE_ACCESS`, value the whole line. Then press Return on the server; the screen is
   cleared. Each run of `update-setup.sh` makes a new line, and the old one stops working.

On the Mac mini (SSH through Cloudflare):

8. In Terminal, once: `brew install cloudflared`, then add these lines to `~/.ssh/config`:

   ```
   Host chetana-server
     HostName ssh.chetana-residence.com
     User root
     ProxyCommand /opt/homebrew/bin/cloudflared access ssh --hostname %h
   ```

9. `ssh chetana-server` opens a Cloudflare page in the browser: type your email and the code it
   sends. You are then on the server. From that session, close the public SSH door:

   ```sh
   sh /opt/prm/app/deploy/cloud/close-ssh.sh
   ```

   It refuses in a session that did not come through Cloudflare, so it cannot lock you out. If
   Cloudflare is ever down, DigitalOcean's Recovery Console still works; there,
   `ufw allow OpenSSH` opens the public door again.

The versions on the server: `/opt/prm/app` points at the live version in `/opt/prm/releases`,
and the previous version is kept there for a quick way back. The update logs are in
`/var/lib/prm/updates`.

## Never do this

- Never delete `/etc/prm/key/totp_protection_key`: every sign-in code stops working.
- Never delete `/etc/prm/jobs-secrets/prm_production_backup_encryption_key`: the backups and the
  copies in Spaces can no longer be opened.
- Never run `compose.sh down -v`: `-v` deletes the database.
- Never copy anything from `/etc/prm` into a message, a file in the repository or a screenshot.
  The backup key goes only into your password manager.
- Once the server is the live app, never run "Set up Telegram test.command" on the Mac: it takes
  the bots back to the Mac test app.
- Never copy the `CLOUD_UPDATE_ACCESS` line or the Cloudflare Client Secret anywhere but GitHub.
- Never make the repository private without telling Claude: GitHub's free check time then runs
  out within days (no change can be merged), the Update cloud button loses your approval step,
  and the server can no longer get the code.

## Still to come (later steps of the same plan)

- The server is built from the Mac mini, then the phase 7 tests with fake data, then go-live day
  with a clean start.
- The staff files, inspection photos and Telegram photos on the server's disk are in the
  droplet's weekly backup only, not in the hourly backups or the copies.
