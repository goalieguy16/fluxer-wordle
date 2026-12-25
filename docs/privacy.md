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
| The daily puzzle answer | `puzzles` | Cached from the NYT endpoint |

Player game history is keyed by Fluxer user and date, not by community: a player's games count in every community
served by the same bot, while membership, channels and leaderboards are kept separately per community.

## What other people can see

- `!wordle stats [@user]` shows anyone's streaks, win rate and guess distribution to the channel.
- Leaderboard posts and result cards show the player's mention, avatar and a colour-only grid (never letters).
- The web app shows a player only their own game. The answer is withheld until their game is over.

## What leaves the server

Requests to your Fluxer instance (API, gateway, OAuth, avatar images), to the NYT endpoint for the daily word, and once a
day to GitHub's public API to ask for the latest release number (sends nothing about your community or players; GitHub
sees your server's IP address like any web request; disable with `UPDATE_CHECK=off`). No analytics, advertising or tracking. The web app sets a single sign-in cookie and a short-lived login-state cookie.

## Retention

Games and users are kept until the operator deletes them. Expired sessions are purged hourly.

## Deleting a player's data

Replace `USER_ID` with the player's Fluxer user ID. This removes their account record, games, sessions and membership
cache from this server. The service can keep running.

```bash
cd /opt/fluxer-wordle
sudo -u wordle node --disable-warning=ExperimentalWarning -e "
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync('data/wordle.db');
const id = 'USER_ID';
for (const [table, col] of [['sessions','user_id'], ['games','user_id'], ['guild_players','user_id'], ['users','id']])
  console.log(table, db.prepare('DELETE FROM ' + table + ' WHERE ' + col + ' = ?').run(id).changes, 'row(s) removed');
"
```

Posts already made in a channel (leaderboard images and result cards) are ordinary chat messages; remove them in Fluxer if needed.
If the player signs in again, a fresh record is created.
