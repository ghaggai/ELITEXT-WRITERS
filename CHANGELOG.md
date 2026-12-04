# Changelog

Versions follow `major.minor.patch`: fixes raise the patch number, new features the minor number, and breaking changes the major number.

## Unreleased

- Corrected contractor withholding remittance tracking to calculate each payment's five-working-day KRA deadline and record remittances by deadline.

## 1.0.0 (4 December 2026)

First completed release, consolidating all earlier development versions and pre-launch hardening.

- Fixed opening and cloud sign-in of the macOS (Intel) build.
- Fixed the upgrade check that blocked existing databases.
- Fixed fresh replay of the cloud database migrations.
- Fixed account takeover in member provisioning and deployed the server-side permission fix.
- Fixed identical bank statement lines being dropped.
- Moved privileged permission evaluators out of the API-exposed schema and hardened row-level security policy evaluation.
- Prevented concurrent stale-link retries from resetting an active client onboarding submission.
- Enabled a restrictive Tauri Content Security Policy and limited filesystem access to app data and user-selected files.
- Removed automatic opening of exported files; users open saved files from their chosen location.
- Removed personal contact and bank details from public fresh-install defaults; configure payment details locally after installation.
