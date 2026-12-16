# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [Unreleased]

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
