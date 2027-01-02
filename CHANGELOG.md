# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Fixed
- `!wordle status` could say "up to date" for up to a day after a new release, because it repeated the result of the daily
  check. It now asks GitHub when you run it (at most once every five minutes) and says how long ago it checked.
- On a phone held sideways, the first and last rows of the board were partly cut off. The board and keyboard now sit side by
  side there, so all six rows are visible.
- On very narrow phones (320 px wide), the "Wordle" title touched the statistics icon.

### Removed
- The "Your avatar URL" line in `!wordle status`, a leftover troubleshooting aid. `npm run avatar-diag` does that job.

## [1.2.1] - 2026-12-30

### Security
- Updated locked dependency versions to patched releases, fixing 7 advisories:
  - `ws` 8.23.1 to 8.23.4: four denial-of-service advisories (GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr,
    GHSA-8862-65x6-997w, GHSA-25qv-j4h4-x525). `ws` is what the bot uses to connect to the Fluxer gateway.
  - `minimatch` 11.0.13 to 11.0.33: GHSA-p9q2-3w37-w9wr and GHSA-x3pc-7mcg-p4r2, plus GHSA-69rp-mmxg-f33g in its helper
    `@isaacs/nonrecursive-glob-match`.
- Two `glob` advisories (GHSA-ph72-6qx5-m2gq moderate, GHSA-w4g8-mp59-hhc3 low) are still reported, through
  `@fastify/static`, whose newest release uses glob 14 (the fixes are in glob 15). `glob` is only called when that plugin
  runs with `wildcard: false`; this app uses the default, so the affected code is never run.

### Changed
- `@discordjs/core` 2.7.0 to 2.8.0 (and `discord-api-types` 0.38.62 to 0.38.65).

## [1.2.0] - 2026-12-26

### Added
- **Hard Mode is now held by the server.** It is chosen with a game's first guess and stored with the game, so it can't be
  bypassed from another tab or a crafted request. It can be switched off mid-game (the game then no longer counts as hard
  mode) but never on. A game that stays in Hard Mode is marked `*` in the shared result (`Wordle 2,014 4/6*`), in result
  cards ("on Hard Mode") and in the daily recap. The page shows the server's mode on reload or on another device.
- **Daily database backups** to `data/backups` (`BACKUP_DIR`, `BACKUP_KEEP`, default 14), plus an automatic copy of the
  database before it is upgraded to a newer layout. Restore steps are in the deployment guide.
- **Player opt-out**: `!wordle optout` / `!wordle optin`. Opted-out players get no result cards, are left out of the
  daily recap and group streak, and cannot be looked up by others. They can still play.
- **Puzzle prefetch** (`PREFETCH_DAYS`, default 2): upcoming puzzles are fetched ahead of time, so short NYT outages
  don't stop play and midnight no longer waits on a live request.
- **Rate limiting** on the web API, generous enough that real players never see it (`RATE_LIMIT=off` disables it).
- `npm run delete-user -- <id> [--yes]`: shows, then removes, everything stored about one player.
- A clear startup message on unsupported Node versions (needs 22.13+), and CI now also tests the oldest supported Node.
- Tests for daylight-saving transitions in the scheduler; type-checking now covers tests and scripts.

### Changed
- The bundled word list and font moved from `data/` to `assets/`, so `data/` holds only the live database and backups.
  If `.env` sets `ALLOWED_WORDS_PATH` or `FONT_PATH` to `./data/...`, update or remove them (startup says so).
- `!wordle stats @user` only works for members of the community, and never for players who opted out.
- The leaderboard membership cache lasts one day instead of seven.
- `DEV_LOGIN=1` now also requires `HOST` to be a loopback address.
- `FONT_PATH` and the new settings are validated at startup; README source map, `.env.example` and screenshot refreshed.

## [1.1.0] - 2026-12-24

### Added
- Update notice: once a day the app asks GitHub whether a newer release exists and says so in the log and in
  `!wordle status` (which now also shows the running version). It only reads public release information and never
  updates anything. Turn it off with `UPDATE_CHECK=off`; forks can use `UPDATE_CHECK_REPO`.
- `!wordle mentions ping|quiet` (per community): `ping` makes the player mentions in result cards and the daily recap real
  mentions, so names show in phone push notifications; `quiet` (default) keeps them non-notifying.
- `docs/privacy.md`: what is stored, who can see it, and how to delete a player's data.
- README FAQ (do you need to self-host Fluxer, running several instances, push-notification names), a CI status badge,
  and a note on which Fluxer versions and hosts have been tested.
- Tests for per-timezone scheduling, mention fallbacks, concurrent guesses, and the bot commands themselves.
- Hard mode toggle in the web app (off by default); while it is on, the server enforces the rule. Thanks to @averyfollett (#10).

### Changed
- Result cards and the daily recap no longer use bold text: Fluxer keeps markdown in push previews, so it showed as
  literal asterisks on lock screens.

### Fixed
- A browser tab left open past midnight no longer applies guesses to the new day's puzzle. Each guess now carries the day
  and row count the page believes it is on; if the server is on a new day (`wrong_day`) or another tab has played
  (`out_of_sync`), the guess is refused and the page reloads the right game instead of freezing or drawing the guess
  in the wrong row. Open tabs also switch to the new puzzle on their own at midnight and when you return to them.
- A dropped connection while submitting a guess no longer leaves the on-screen keyboard dead.
- The "next puzzle" time was an hour off on the two daylight-saving change days each year.
- `!wordle post yesterday` followed by `!wordle post today` no longer trips the cooldown; the 60-second cooldown is now
  per community and per requested day.
- Settings are validated at startup. A post time like `8:30` (no leading zero) used to mean the daily leaderboard
  silently never posted; a mistyped `PUZZLE_TIMEZONE` used to crash the app at runtime.
- The daily post never reports a puzzle day that is still being played in `PUZZLE_TIMEZONE` (communities far east of it
  used to post mid-puzzle), and it still fires at each community's own local post time in every timezone.
  `!wordle post` uses the same puzzle-day rule.
- When the leaderboard image or a result card falls back to plain text, mentions still follow the community's mention
  setting, so the fallback no longer pings players in `quiet` mode.
- The hourly maintenance job can no longer crash the process with an unhandled rejection.
- Deployment guide: updates no longer fail with git's "dubious ownership" error.

### Security
- `!wordle setup #channel` refuses channels that belong to a different community.
- `DEV_LOGIN=1` is refused unless `PUBLIC_URL` is localhost.
- Added `Content-Security-Policy` and `X-Frame-Options` headers.
- `X-Forwarded-*` headers are only trusted from loopback/private networks by default (`TRUST_PROXY`).
- Extra systemd sandboxing; the deployment guide builds as the service user instead of root.

## [1.0.0] - 2026-12-16

### Added
- Web app with Fluxer OAuth2 sign-in: Wordle-style board, keyboard, tile animations, stats and share screens, light/dark theme,
  responsive layout, and an animations toggle.
- Daily answer from the NYT endpoint (cached in SQLite) and an open valid-guess word list.
- Bot prefix commands: `play`, `stats`, `post`, `help`, and admin `setup`, `time`, `timezone`, `live`, `status`.
- Daily leaderboard post (default 08:30 per community timezone) rendered as an image, with a group streak.
- Per-player result cards posted when a game finishes (`!wordle live on|off`).
- Per-player streaks, win rate and guess distribution; multi-community support.
- Avatar handling that detects and skips scrambled stills of animated avatars; `npm run avatar-diag` diagnostic.
- Automatic SQLite schema migrations.

### Fixed
- `!wordle status` no longer makes Fluxer embed the avatar URL as a link preview.

### Security
- Uses `@fastify/static` 11 (fixes known advisories in earlier versions); `npm audit` reports no vulnerabilities.

[Unreleased]: https://github.com/goalieguy16/fluxer-wordle/compare/v1.2.1...HEAD
[1.2.1]: https://github.com/goalieguy16/fluxer-wordle/compare/v1.2.0...v1.2.1
[1.2.0]: https://github.com/goalieguy16/fluxer-wordle/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/goalieguy16/fluxer-wordle/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/goalieguy16/fluxer-wordle/releases/tag/v1.0.0
