# Jungle Soldier

A browser run-and-gun game in 3D: 36 stages across six zones, from the jungle to the Alien City, with a Quartermaster, 16 weapons, soldier upgrades and New Game+.

Players create an account with an avatar name and password to save their progress online and post scores to the leaderboards. Guests can play without saving.

## Controls

- Hold W or Up to run; S or Down brakes. A/D strafe, double-tap to roll, Space jumps.
- Aim with the mouse, hold left click to fire. E or right click throws a grenade. Q swaps weapons.
- Esc pauses. M toggles music.

## How it is built

- Static JavaScript on Three.js (`vendor/`), no build step: `index.html`, `game.js`, `campaign.js`, `levels.js`, `soldier.js`, `music.js`, `art/`.
- `profiles.js`: accounts and the cloud save. `online.js`: API client, leaderboards and the feedback form.
- `api/`: Vercel functions backed by Upstash Redis.
  - `account` signs players up and in (scrypt password hashes, signed 90-day tokens).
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

## Run it locally

```sh
redis-server --port 6390 --daemonize yes
SESSION_SECRET=dev-secret-1234567890 ADMIN_KEY=dev-admin-key-1 node dev/server.mjs
```

Then open http://127.0.0.1:8790/. Add `?unlock=all` for tester mode (every level open, local only, no scores posted).

Created by Prashant Kumar, built with Claude and Codex.
