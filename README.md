# Fluxer Wordle

[![CI](https://github.com/goalieguy16/fluxer-wordle/actions/workflows/ci.yml/badge.svg)](https://github.com/goalieguy16/fluxer-wordle/actions/workflows/ci.yml)

A daily Wordle for **self-hosted [Fluxer](https://github.com/fluxerapp/fluxer) communities**: a Wordle-style web app
(sign in with your Fluxer account), a bot that posts spoiler-free result cards and a morning leaderboard, plus streaks and stats.

It reads your instance's own endpoints from `/.well-known/fluxer` and uses Fluxer's standard bot and OAuth2 features, so
it should work on **hosted Fluxer ([fluxer.app](https://fluxer.app)) as well as self-hosted instances**. So far it has
only been tested on a self-hosted instance (2026.1202 to 2026.1206); reports from hosted Fluxer are welcome. Each
instance needs its own application and bot token, and one running copy of this app serves one instance.

<p align="center">
  <img src="docs/images/game.png" alt="The game on a phone" width="260">
  &nbsp;&nbsp;
  <img src="docs/images/leaderboard.png" alt="Daily leaderboard image posted by the bot" width="420">
</p>

## Features

- **Web app** that closely follows the look and feel of the NYT game: tile flips, on-screen and physical keyboard,
  stats and guess-distribution screen, share button, light/dark theme, responsive down to small phones.
- **Daily word** from the NYT daily-puzzle endpoint, cached locally (see the [disclaimer](#disclaimer)).
- **Daily leaderboard**: a new post each morning (default 08:30, configurable per community) with yesterday's finished
  players: fewest guesses wins, ties go to whoever finished first. Colour-only grids, never any letters.
- **Result cards**: when someone finishes, the bot posts their card to the channel (can be switched off).
- **Streaks and stats**: per-player streaks, win rate and guess distribution, plus a group streak.
- **Multi-community**: each community has its own results channel, post time, timezone and leaderboard. A player's game history is shared by all communities served by the same bot (see [Data and privacy](docs/privacy.md)).
- **Small footprint**: one Node.js process, one SQLite file, no Docker required.
- **Hard Mode**: an optional toggle that requires later guesses to use every revealed hint. The server holds the mode for
  each game, so it can't be dodged, and a game that stays in Hard Mode is marked `*` in the shared result.
- **Privacy and operations**: players can opt out of being shown (`!wordle optout`), the app backs up its database daily,
  limits request rates, prefetches upcoming puzzles, and tells you when a newer release exists.

## Requirements

- A Fluxer instance you can create an application on (developed against Fluxer `2026.1202`; other versions untested)
- Node.js **22.13 or newer** (uses the built-in `node:sqlite`)
- A hostname players can reach for the web app (HTTPS recommended), usually behind a reverse proxy
- Outbound HTTPS to your Fluxer instance and to `www.nytimes.com`

## Quick start

### 1. Create the Fluxer application

In **User Settings → Applications**, create an application, then:

1. Copy the **Bot token** and the **Client secret** (keep both private).
2. Under **Redirect URIs**, add `https://wordle.example.com/auth/callback` (your real `PUBLIC_URL` + `/auth/callback`).
3. Invite the bot to your community with permissions: *View channel, Send messages, Attach files, Embed links, Read message history*.

### 2. Install

```bash
git clone https://github.com/goalieguy16/fluxer-wordle.git
cd fluxer-wordle
cp .env.example .env          # then edit it
npm ci
npm run build
npm start
```

For a production install with systemd, see [docs/deployment.md](docs/deployment.md).

### 3. Configure the leaderboard

In your community:

```
!wordle setup #daily-games
!wordle status
```

`status` confirms the channel, the post time, and that today's puzzle could be fetched.

## Commands

Fluxer (as of `2026.1202`) does not offer slash commands to bots, so commands are prefix messages (default `!`, `!w` also works).

| Command | Who | What it does |
|---|---|---|
| `!wordle` / `!wordle play` | everyone | Link to today's puzzle |
| `!wordle stats [@user]` | everyone | Streaks, win rate, guess distribution |
| `!wordle post [yesterday\|today]` | everyone | Post the leaderboard now (60 s cooldown per community) |
| `!wordle optout` / `!wordle optin` | everyone | Hide yourself from result posts and other people's stats lookups (you can still play) |
| `!wordle help` | everyone | Command list |
| `!wordle setup [#channel]` | admins | Set the results channel (default: current channel) |
| `!wordle time HH:MM` | admins | Daily post time, 24 h |
| `!wordle timezone Area/City` | admins | Timezone for the post time |
| `!wordle live on\|off` | admins | Post a result card whenever someone finishes |
| `!wordle mentions ping\|quiet` | admins | `quiet` (default): clickable names, no notifications. `ping`: names also show in phone push notifications, and the named player gets a mention notification |
| `!wordle status` | admins | Settings and diagnostics |

"Admins" are the community owner, anyone with *Administrator* or *Manage Community*, or user IDs in `ADMIN_USER_IDS`.

## Configuration

All settings are environment variables (see [`.env.example`](.env.example)).

| Variable | Required | Default | Description |
|---|---|---|---|
| `FLUXER_INSTANCE` | yes | | Base URL of your Fluxer instance |
| `FLUXER_BOT_TOKEN` | yes | | Bot token (`<application_id>.<secret>`) |
| `FLUXER_CLIENT_SECRET` | yes | | OAuth2 client secret (web sign-in) |
| `PUBLIC_URL` | yes | `http://localhost:3000` | Public URL of the web app, no trailing slash |
| `FLUXER_CLIENT_ID` | no | id in the bot token | Application ID |
| `PORT` / `HOST` | no | `3000` / `0.0.0.0` | Where the web server listens |
| `TRUST_PROXY` | no | `loopback,linklocal,uniquelocal` | Peers allowed to send `X-Forwarded-*` headers (IPs/CIDRs, `true` or `false`) |
| `PUZZLE_TIMEZONE` | no | `America/New_York` | Timezone that decides when a new puzzle starts. **Set this to your community's own timezone** |
| `DEFAULT_POST_TIME` | no | `08:30` | Default leaderboard time for new communities |
| `COMMAND_PREFIX` | no | `!` | Bot command prefix |
| `ADMIN_USER_IDS` | no | | Comma-separated extra admin user IDs |
| `DB_PATH` | no | `./data/wordle.db` | SQLite file |
| `ALLOWED_WORDS_PATH` | no | `./assets/allowed.txt` | Valid-guess list, one word per line |
| `NYT_URL` | no | NYT daily endpoint | Override the answer source |
| `FONT_PATH` | no | `./assets/fonts/Inter.ttf` | Font used for leaderboard images |
| `PREFETCH_DAYS` | no | `2` | Fetch this many upcoming puzzles ahead of time (0 = off). Rides out short NYT outages and makes midnight instant. Stored answers are in the database, so operators could look ahead; set 0 if you'd rather not |
| `BACKUP_DIR` | no | `./data/backups` | Where daily database backups go |
| `BACKUP_KEEP` | no | `14` | How many daily backups to keep (0 = no backups) |
| `RATE_LIMIT` | no | on | Request limits on the web API (very generous). `off` disables them |
| `UPDATE_CHECK` | no | on | Check GitHub for a newer release, once a day and when an admin runs `!wordle status`. `off` disables it |
| `UPDATE_CHECK_REPO` | no | repository in `package.json` | GitHub `owner/name` to check, for forks |
| `DEV_LOGIN` | no | off | Enables `/dev-login`. Refused at startup unless `PUBLIC_URL` is localhost |

Settings are checked at startup: a bad timezone, a post time like `8:30` instead of `08:30`, or an invalid port stops the
app with a clear message instead of failing quietly later.

## How it works

- **Sign-in**: OAuth2 authorization-code flow with the `identify` scope only; a 30-day session cookie afterwards.
- **Game state lives on the server.** Guesses are validated and scored server-side, and the answer is never sent to the
  browser until the game is over.
- **One puzzle day for everyone**, defined by `PUZZLE_TIMEZONE`, so every leaderboard lines up.
- **Hard Mode** is held by the server. It is chosen with a game's first guess, can be switched off but never on
  mid-game, and a game that stays in hard mode to the end is marked `*` in the shared result (as on the NYT site).
- **Membership**: a player appears in a community's leaderboard only if the bot can confirm they are a member of it.
- **Backups**: once a day the app writes a consistent copy of the database to `data/backups` and keeps the last 14
  (see [docs/deployment.md](docs/deployment.md#backups) to restore, or to copy them off the machine).
- **Avatars**: animated avatars are fetched as an animated rendition (first frame is drawn); a built-in check discards
  scrambled stills and falls back to initials.

```
src/
  index.ts        entry point: checks Node version     app.ts         startup and wiring
  config.ts       environment settings, validation     bot.ts         prefix commands
  db.ts           SQLite schema, migrations, queries   leaderboard.ts daily results post
  game.ts         scoring + hard mode rules (pure)     livepost.ts    per-player result cards
  stats.ts        streak/stat maths (pure)             scheduler.ts   daily post timer
  dates.ts        timezone and puzzle-day maths        render.ts      leaderboard image
  service.ts      game flow                            avatar.ts      avatar fetching + sanity check
  nyt.ts          daily answer client + prefetch       fluxer.ts      instance discovery, gateway client
  backup.ts       daily database backups               mentions.ts    mention rules (ping / quiet)
  ratelimit.ts    request limiter                      cooldown.ts    command cooldowns
  update.ts       "newer release?" check               version.ts     version parsing and comparison
  web/server.ts   HTTP, OAuth, JSON API
public/           the web app (plain HTML/CSS/JS, no build step)
assets/           bundled guess list and font (read-only)
data/             the live database and its backups (created at runtime, never committed)
scripts/          preview image, avatar diagnostics, delete-user, local dev server
test/             node:test suites
```

## Development

```bash
npm ci
npm test                # unit + integration tests
npm run typecheck
npm run dev-server      # play the web app locally with a stubbed answer, no Fluxer or NYT needed
npm run preview         # renders a sample leaderboard to preview.png
npm run avatar-diag     # compares avatar renditions on your instance (needs .env and a populated database)
npm run delete-user -- <id>   # show (then with --yes remove) everything stored about one player
```

See [CONTRIBUTING.md](CONTRIBUTING.md). Having trouble? Try [docs/troubleshooting.md](docs/troubleshooting.md).

## FAQ

**Do I have to self-host Fluxer to use this?**
No, but you do need somewhere to run this app. It is not installed *inside* Fluxer. It is a small program (the game's
website and the bot, in one) that signs in to Fluxer as a bot account and has to stay running on a computer: a home
server, a spare PC, a Raspberry Pi or a small VPS. It also needs a web address for the game page (see
[docs/deployment.md](docs/deployment.md)). Hosted Fluxer ([fluxer.app](https://fluxer.app)) should work the same way but
is untested.

**How will I know there's a new version?**
The app checks GitHub for a newer [release](https://github.com/goalieguy16/fluxer-wordle/releases) once a day, and again
when an admin runs `!wordle status`. If there is one, it logs a message and `!wordle status` says so. It never updates itself: follow
[Updating](docs/deployment.md#updating) when you're ready. Versions follow [semantic versioning](https://semver.org/)
(`MAJOR.MINOR.PATCH`); the [changelog](CHANGELOG.md) lists what changed. Set `UPDATE_CHECK=off` to disable the check.

**Can one copy serve more than one Fluxer instance?**
No. Each instance has its own application and bot token, and one running copy is tied to one instance. To serve a second
instance, run a second copy with its own `.env`, database file, port and hostname. Several communities on the *same*
instance can share one copy.

**Why do phone notifications show `@123456789...` instead of a player's name?**
Fluxer builds the notification text from the message's list of mentioned users. By default the bot posts mentions that
don't notify anyone (`quiet`), so a player isn't on that list: the name is clickable inside the app, but a phone
notification shows the raw ID. An admin can run `!wordle mentions ping` to make them real mentions: names then show
everywhere, and the named player receives a mention notification. Switch back any time with `!wordle mentions quiet`.

## Data and privacy

Everything is stored locally in the operator's SQLite file: Fluxer user IDs, usernames, avatar IDs, every guess and
result, and hashed login sessions. Nothing is sent to analytics or any third party. Players' stats are visible to others in
the community through `!wordle stats` and the leaderboard posts. See [docs/privacy.md](docs/privacy.md) for the full list,
retention, and how an operator deletes a player's data.

## Disclaimer

This is an unofficial fan project. It is **not affiliated with, endorsed by, or sponsored by The New York Times Company
or Fluxer**. "Wordle" is a trademark of The New York Times Company.

The daily solution comes from an unofficial, undocumented NYT endpoint that can change or be restricted at any time,
and its terms of use may not permit automated access. The project is meant for small, private communities; if you run
it publicly, you are responsible for making sure your use is allowed, and you may want to use your own name and
branding. The repository does not contain the NYT answer list, and the guess list is an open word list, not the NYT's.

## License

[MIT](LICENSE). Bundled third-party data and fonts are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
