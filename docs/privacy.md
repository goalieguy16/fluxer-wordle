# Data and privacy

This describes what the software stores and shares. If you run it, you are the operator of that data, and you are
responsible for telling your community about it and for complying with the laws that apply to you. This is not legal advice.

## What is stored (in `data/wordle.db`, on the operator's server)

| Data | Where | Why |
|---|---|---|
| Fluxer user ID, username, display name, avatar ID | `users` | Sign-in, leaderboard names and avatars |
| Every guess, the result, and start/finish times | `games` | Gameplay, stats, leaderboard |
| Hashed session tokens (SHA-256) and expiry | `sessions` | Keeping you signed in (30 days); raw tokens are never stored |
| Community ID, results channel, post time, timezone, live-card setting | `guilds` | Per-community settings |
| Which users the bot confirmed as members of which community | `guild_players` | So only members appear on a community's leaderboard |
| Which daily posts were already sent | `posts` | Avoid posting twice |
| The daily puzzle answer, including the next couple of days' | `puzzles` | Cached from the NYT endpoint (see `PREFETCH_DAYS`); whoever can read the database can see upcoming answers |
| Whether you opted out of being shown by the bot, and whether a game was played in Hard Mode | `users`, `games` | Honouring `!wordle optout`; marking Hard Mode results |

Player game history is keyed by Fluxer user and date, not by community: a player's games count in every community
served by the same bot, while membership, channels and leaderboards are kept separately per community.

## What other people can see

- `!wordle stats [@user]` shows another member's streaks, win rate and guess distribution to the channel, unless they have opted out. It refuses people who are not in the community.
- Leaderboard posts and result cards show the player's mention, avatar and a colour-only grid (never letters).
- The web app shows a player only their own game. The answer is withheld until their game is over.

## What leaves the server

Requests to your Fluxer instance (API, gateway, OAuth, avatar images), to the NYT endpoint for the daily word, and once a
day, plus when an admin runs `!wordle status`, to GitHub's public API to ask for the latest release number (sends nothing about your community or players; GitHub
sees your server's IP address like any web request; disable with `UPDATE_CHECK=off`). No analytics, advertising or tracking. The web app sets a single sign-in cookie and a short-lived login-state cookie.

## Opting out

`!wordle optout` (in any channel) hides you from the bot: no result cards, not in the daily recap, not counted in the group
streak, and nobody else can look up your stats. You can still play. `!wordle optin` reverses it. Your game history is still
stored; for removal see below.

## Retention

Games and users are kept until the operator deletes them. Expired sessions are purged hourly.

## Deleting a player's data

Run this on the server as the service user, with the player's numeric Fluxer user ID. Without `--yes` it only shows what
is stored; with `--yes` it removes their account record, games, sessions and membership cache. The service can keep
running.

```bash
cd /opt/fluxer-wordle
sudo -u wordle npm run delete-user -- USER_ID          # dry run: shows what would be removed
sudo -u wordle npm run delete-user -- USER_ID --yes    # removes it
```

Posts already made in a channel (leaderboard images and result cards) are ordinary chat messages; remove them in Fluxer
if needed. Deleting a player also removes their opt-out setting; if they sign in again a fresh record is created, so ask
them to run `!wordle optout` again if they want to stay hidden. Backups made earlier still contain the player until
they age out (14 days by default).
