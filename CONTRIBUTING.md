# Contributing

Thanks for helping out! Bug reports, ideas and pull requests are welcome.

## Getting set up

```bash
git clone https://github.com/goalieguy16/fluxer-wordle.git
cd fluxer-wordle
npm ci
npm test
npm run dev-server     # play locally with a stubbed answer
```

Node.js 22.13+ is required (see `.nvmrc`).

## Before opening a pull request

- `npm run typecheck`, `npm run build` and `npm test` must pass (CI runs them).
- Add or update tests for behaviour changes. Scoring, stats and date logic are pure and easy to test.
- Keep changes focused; mention user-visible changes in `CHANGELOG.md` under *Unreleased*.
- Never commit secrets, real user IDs, or your instance's domain. Use `example.com` in docs and tests.

## Guidelines

- **Spoilers:** nothing sent to the browser or posted to a channel may reveal letters or the answer before a game ends.
  The server holds the answer; clients only get per-tile marks.
- **Fluxer differences:** the Fluxer API resembles Discord's but is not identical. Prefer verified behaviour over assumptions,
  and degrade gracefully (the code already retries with simpler message payloads).
- The web app is intentionally dependency-free plain JS/CSS with no build step.

## Making a release (maintainers)

Versions are `MAJOR.MINOR.PATCH`: **patch** for fixes only, **minor** for new backward-compatible features, **major**
for breaking changes (a renamed setting, a removed command, a manual migration step).

1. Move the *Unreleased* entries in `CHANGELOG.md` under a new `## [X.Y.Z] - date` heading and update the links at the bottom.
2. `npm version X.Y.Z --no-git-tag-version` (updates `package.json` and `package-lock.json`), commit, and push to `main` once CI is green.
3. Tag that commit and push the tag: `git tag -a vX.Y.Z -m "vX.Y.Z" && git push origin vX.Y.Z`.
4. On GitHub: **Releases → Draft a new release**, choose the tag, paste the changelog section as the notes, and **Publish release**.

Step 4 matters: running instances learn about updates from the latest *published release*, not from tags or commits.
Mark release candidates as "pre-release" and instances will ignore them.

## Reporting bugs

Use the issue template and include your Fluxer version, Node version, and relevant log lines (remove tokens and IDs you
consider private). For security issues see [SECURITY.md](SECURITY.md).
