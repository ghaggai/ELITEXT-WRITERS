# Changelog

Versions follow `major.minor.patch`: fixes raise the patch number, new features the minor number, and breaking changes the major number.

## Unreleased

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
