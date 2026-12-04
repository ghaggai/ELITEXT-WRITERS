# Changelog

Versions follow `major.minor.patch`: fixes raise the patch number, new features the minor number, and breaking changes the major number.

## Unreleased

- Corrected contractor withholding remittance tracking to calculate each payment's five-working-day KRA deadline and record remittances by deadline.
- Restricted desktop filesystem access to the application backup directory and user-selected files; removed unrestricted path-opening access.
- Enabled a restrictive Tauri Content Security Policy for bundled content and the configured Supabase endpoint.
- The macOS build reads the Supabase URL and publishable key from GitHub repository secrets.
- Fixed adding team member logins: the server function now has permission to read and save memberships.
- Deployed the member provisioning security fix to Supabase.

## 1.0.0 (4 December 2026)

First completed release, consolidating all earlier development versions.

- Fixed opening and cloud sign-in of the macOS (Intel) build.
- Fixed the upgrade check that blocked existing databases.
- Fixed fresh replay of the cloud database migrations.
- Fixed account takeover in member provisioning.
- Fixed identical bank statement lines being dropped.
