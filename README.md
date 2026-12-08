# Strike Commando

Play at https://strike-commando.vercel.app (formerly Jungle Soldier).

A browser run-and-gun game in 3D: 36 stages across six zones, from the jungle to the Alien City, with a Quartermaster, 16 weapons, soldier upgrades and New Game+.

Players create an account to save their progress online and post scores to the leaderboards: an avatar name plus a password, an email, or both. An email lets them recover the account or sign in with a 6-digit emailed code instead of a password. Avatar names are checked for offensive words in English, Hindi, Spanish, German and French. Guests can play without saving.

## Controls

- Hold W or Up to run; S or Down brakes. A/D strafe, double-tap to roll, Space jumps.
- Aim with the mouse, hold left click to fire. E or right click throws a grenade. Q swaps weapons.
- Esc pauses. M toggles music.

## How it is built

- Static JavaScript on Three.js (`vendor/`), no build step: `index.html`, `game.js`, `campaign.js`, `levels.js`, `soldier.js`, `music.js`, `art/`.
- `profiles.js`: accounts and the cloud save. `online.js`: API client, leaderboards and the feedback form.
- `api/`: Vercel functions backed by Upstash Redis.
  - `account` signs players up and in: passwords (scrypt hashes), emailed codes (10 minutes, 5 tries), recovery emails, signed 90-day tokens. `_names.js` is the name filter, `_mail.js` sends the codes.
  - `save` stores each player's whole save.
  - `score` updates four boards (level score, fastest clear, zone total, campaign total) per difficulty, for this week, month, year and all time (UTC).
  - `leaderboard` reads a board. `feedback` stores feedback; `/admin.html` reads it with the admin key.
- Dev notes, older changelogs, test tools and concept art from V7 to V17 are on the `archive` branch.

## Settings (Vercel environment variables)

| Name | What it is |
| --- | --- |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Added by the Upstash Redis integration |
| `SESSION_SECRET` | Long random string that signs sign-in tokens. Changing it signs everyone out |
| `ADMIN_KEY` | Password for `/admin.html` (feedback inbox) |
| `RESEND_API_KEY` or `BREVO_API_KEY` | Email service for sign-in codes (one of them) |
| `MAIL_FROM` | Sender, e.g. `Strike Commando <codes@yourdomain.com>` |

Without an email service, password accounts work and the email options say they are not switched on yet.

## Run it locally

```sh
redis-server --port 6390 --daemonize yes
SESSION_SECRET=dev-secret-1234567890 ADMIN_KEY=dev-admin-key-1 MAIL_DEV_LOG=1 node dev/server.mjs
```

Then open http://127.0.0.1:8790/. Email codes are printed in the terminal instead of sent. Add `?unlock=all` for tester mode (every level open, local only, no scores posted).

Created by Prashant Kumar, built with Claude and Codex.
