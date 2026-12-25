# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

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

[Unreleased]: https://github.com/goalieguy16/fluxer-wordle/compare/v1.1.0...HEAD
[1.1.0]: https://github.com/goalieguy16/fluxer-wordle/compare/v1.0.0...v1.1.0
[1.0.0]: https://github.com/goalieguy16/fluxer-wordle/releases/tag/v1.0.0
