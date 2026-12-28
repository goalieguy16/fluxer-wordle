# Troubleshooting

Start with the log: `journalctl -u fluxer-wordle -n 100 --no-pager`, and `!wordle status` in your community.

| Symptom | Likely cause and fix |
|---|---|
| Web page shows JSON like `{"status":"OK",...}` or a 404 from another service | The reverse proxy forwards to the wrong place. `127.0.0.1` only works if the proxy runs on the **same machine** as the app. Use the app host's LAN address, and make sure `HOST` is not `127.0.0.1` in that case. |
| `curl` to the app from the proxy host returns nothing | The app is bound to `127.0.0.1` (`HOST`) or a firewall blocks the port. |
| Sign-in fails or says the redirect URI is not registered | `PUBLIC_URL + /auth/callback` must be listed exactly (scheme, host, port, no trailing slash) under the application's *Redirect URIs*. |
| `401` / "Authentication failed" at startup | Wrong credential. The bot needs the **Bot token**, not the OAuth *Client secret*. Regenerate the bot token and copy it fully. |
| `!wordle status` says the puzzle is unavailable | The server cannot fetch the daily answer. Check outbound access to `www.nytimes.com`; the endpoint is unofficial and may change. |
| Commands do nothing | Check that the bot can view and send messages in that channel, that it is online (look for the gateway connection in the log), and that `COMMAND_PREFIX` matches what you type. |
| Morning leaderboard did not post | Run `!wordle status` (is a channel set?). Nobody finishing yesterday's puzzle means nothing is posted. The scheduler logs `[scheduler]` lines. |
| Admin commands refused | Needs community owner, *Administrator* or *Manage Community*. Add your user ID to `ADMIN_USER_IDS` as a fallback. |
| Phone notifications show `@` plus a long number instead of a player's name | Fluxer only resolves names in push notifications for real mentions. An admin can run `!wordle mentions ping`; the named player then gets a mention notification. `!wordle mentions quiet` goes back to no notifications. |
| App stops at startup saying it needs Node 22.13 or newer | Install a newer Node (see the deployment guide). Check with `node -v`; systemd uses `/usr/bin/node`, not one in your home directory. |
| Startup says the word list was not found at `./data/allowed.txt` | Since 1.2.0 it is in `./assets/`. Remove `ALLOWED_WORDS_PATH` (and `FONT_PATH`) from `.env`, or point them at `./assets/...`. |
| "Slow down a moment" in the web app | The web API's request limit was hit (60 guesses or 120 other requests a minute per player). It clears itself within a minute. `RATE_LIMIT=off` disables it. |
| Leaderboard avatars show initials | Run `npm run avatar-diag`; it prints what your instance returns for each avatar rendition and writes a contact sheet image. |
| Result cards or images missing | The bot needs *Attach files* in the results channel. If uploads fail it falls back to emoji text. |
| Tile flip does not animate | The in-app lightning-bolt button toggles animations. The tile flip does not follow the OS "Reduce motion" setting; the shake/bounce effects do. |

Running `npm run dev-server` lets you test the web app locally with no Fluxer or NYT access.
