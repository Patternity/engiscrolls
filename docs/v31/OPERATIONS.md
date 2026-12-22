# EngiScrolls 3.1 operations

None of the steps below has been performed. Each external step needs the
owner's explicit authorization for that step. Never paste a key, passphrase
or token into chat, an issue or a log.

## Owner actions

### One-time setup (about one hour, then nothing per scroll)

1. **Automated issuer key.** On the offline machine, in a fresh
   `GNUPGHOME`, generate a signing-only key that is separate from the 3.0
   issuer:

   ```sh
   gpg --quick-generate-key 'EngiScrolls Automated Issuer' ed25519 sign 1y
   ```

   This key can only produce `automated-validation` certificates of format
   2. If CI is compromised, it cannot mint 3.0 certificates.
2. **Trust content.** In the trust repository, create `v31-content.json`
   with that key's entry:
   - `issuer: patternity-automated`;
   - `levels: ["automated-validation"]`;
   - `formats: [2]`;
   - a validity window;
   - empty restriction lists.
3. **Delegation (root, offline, once per ≤400 days).**

   ```sh
   npx tsx scripts/v31/cli.ts prepare-delegation v31-content.json 5177B5F358D8C5E7C5079EDBBB3F522718CDCF12 snapshot.pub.asc 400 > delegation.json
   npx tsx scripts/v3/cli.ts sign-trust-delegation delegation.json 2EB6A343748CC356C8856EBE1847048ADE948513 > v31-delegation.json
   ```

   The root unlocks once for this signature only.
4. **Trust repository.** Commit `v31-content.json`, `v31-delegation.json`,
   `.github/workflows/renew-v31.yml` and `.github/workflows/moderate.yml`
   (templates in `docs/v31/trust-repo/`; set `ENGISCROLLS_REVISION` to the
   reviewed main SHA). Set the variable `ENGISCROLLS_MODERATORS` (numeric
   IDs). Run `Renew trust snapshot 2` once to publish `v31-snapshot.json`.
   The existing `SNAPSHOT_*` secrets are reused.
5. **GitHub App** "EngiScrolls Certification", owned by Patternity:
   - Webhook: inactive. User authorization: off.
   - Repository permissions: Contents read and write, Pull requests read and
     write, Metadata read. No other permission, no account permission, no
     events.
   - Installable on any account.
   - Generate a private key and store it with
     `gh secret set ENGISCROLLS_APP_PRIVATE_KEY -R Patternity/engiscrolls < app.pem`,
     then delete `app.pem`.
6. **Patternity/engiscrolls settings:**
   - Open one Issue "EngiScrolls certification requests" (unlocked, pinned).
   - Secrets (set from stdin or the interactive prompt, never on the command
     line): `ENGISCROLLS_V31_ISSUER_KEY` (armored secret key) and
     `ENGISCROLLS_V31_ISSUER_PASSPHRASE`.
   - Variables: `ENGISCROLLS_APP_ID`, `ENGISCROLLS_INTAKE_ISSUE`,
     `ENGISCROLLS_INTAKE_DELETE_COMMANDS=true`,
     `ENGISCROLLS_V31_ISSUER_FINGERPRINT`, and last
     `ENGISCROLLS_V31_INTAKE=enabled`.
   - Set Actions log retention to the minimum the organization allows.
7. **Site.** Build with `VITE_ENGISCROLLS_MODE=v31`,
   `VITE_ENGISCROLLS_INTAKE_ISSUE=<issue URL>` and
   `VITE_ENGISCROLLS_APP_SLUG=<app slug>` (switch only after the pilot).

### Rotation

| What | When | Action |
| --- | --- | --- |
| Snapshot | Daily, automatic | None |
| Delegation | Before 400 days | Repeat step 3 |
| Automated issuer | Yearly or on suspicion | New key, add it to `v31-content.json`, repeat step 3, replace the secret. Keep the old key entry until its certificates are re-issued, or revoke it |
| App key | On suspicion | Generate a new key in the App settings, replace the secret, delete the old key |

### Per scroll

Nothing. Authors request, CI decides, the App delivers and authors merge.
Moderators act only on reports.

## Failure handling

- **GitHub outage during intake.** The `screen` job of the next scheduled
  run recovers unanswered commands younger than 24 hours. Delivery resumes
  idempotently from the deterministic branch.
- **Search outage.** Direct links and pinned agent commands keep working.
- **Snapshot not renewed.** Clients accept a snapshot for up to 7 days. After
  that, online installs stop until it is renewed (offline cached use
  continues). Run `Renew trust snapshot 2` manually.
- **Issuer key compromise.** Suspend issuance with
  `{"action":"suspend",...,"issuance":true}` per affected repository, or
  remove the key from `v31-content.json` and re-delegate (root). Revoke the
  certificates issued during the exposure by certificate ID.

## Migration

`npx tsx scripts/v31/migration-dry-run.ts` (read-only) runs the 3.1 decision
on every legacy revision and compares the signed inventory with the legacy
one. Result: all 10 revisions pass and all current inventories match. See
RESULTS.md.

Migration needs no platform write per scroll. Each owner requests the
current revision once, and the App opens the pull request.

- For the first-party sources, the owner posts five `/certify` comments as
  repository owner or admin. The existing signed commits are used, so no
  personal key is needed.
- Superseded revisions stay in the frozen legacy archive and are not
  re-certified.
- Onboarding 2.3.0 is certified like any other scroll once its signed commit
  is on main.

## Pilot

1. Complete the one-time setup with intake enabled but the site still
   legacy.
2. Two external test authors, without Patternity rights, create one general
   and one agent-only scroll and run Submit → comment → PR → merge.
3. Measure each step. Run Copy for Agent and consume from a clean
   `ENGISCROLLS_HOME` without a token.
4. Exercise reject, revoke and suspend on test certificates.
5. Confirm that the intake Issue is empty after cleanup.

Acceptance: no maintainer action, at most one PR per request, no
platform-side record left.

## Rollback

Disabling 3.1 is instant and loses nothing:

1. Unset `ENGISCROLLS_V31_INTAKE`.
2. Rebuild the site without `VITE_ENGISCROLLS_MODE`.

Certificates already merged stay valid in authors' repositories. The legacy
registry and 3.0 data were never modified. To withdraw trust in everything 3.1
issued, remove the automated key from `v31-content.json` and re-delegate.
