# Security Policy

## Supported versions

Only the latest release receives security fixes.

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Use GitHub's private reporting instead:
go to the repository's **Security** tab and choose **Report a vulnerability**.

Include what you found, how to reproduce it, and the impact you expect. You can expect an acknowledgement
within a few days.

## Handling secrets

The bot token and OAuth client secret grant control of your Fluxer application. Keep them in `.env` (mode `600`),
never commit them, and regenerate them in the Fluxer application settings if you suspect exposure.
`DEV_LOGIN=1` bypasses sign-in and must never be enabled on a reachable server.
