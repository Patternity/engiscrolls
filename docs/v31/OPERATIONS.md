# EngiScrolls 3.1 operations

Production runs EngiScrolls 3.1 only. The one-time setup below was completed on
2026-12-22 and is kept as the reference for rebuilding or rotating it. Every
external change needs the owner's authorization. Never paste a key, passphrase
or token into chat, an issue or a log.

Current values:

| Item | Value |
| --- | --- |
| GitHub App | `engiscrolls-certification`, ID 6345938, owned by Patternity |
| Intake Issue | Patternity/engiscrolls#60 |
| Automated issuer | `247ABDA8741B06DC8DC5EC1796E496A7FA6F11D5` (key only in Actions secrets) |
| Snapshot key | `5177B5F358D8C5E7C5079EDBBB3F522718CDCF12` |
| Root | `2EB6A343748CC356C8856EBE1847048ADE948513` (offline) |
| Delegation | Until 2028-01-26 |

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
   GNUPGHOME=<root keyring> npx tsx scripts/v31/cli.ts sign-delegation delegation.json 2EB6A343748CC356C8856EBE1847048ADE948513 > v31-delegation.json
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
7. **Site.** `Publish EngiScrolls` builds and deploys on every push to main.
   The intake Issue number and the App slug have defaults in
   `src/v31/site.ts`; `VITE_ENGISCROLLS_INTAKE_ISSUE` and
   `VITE_ENGISCROLLS_APP_SLUG` override them.
   The site is served at `https://engiscrolls.dev`, a Pages custom domain
   verified for the organization; `www` and `patternity.github.io/engiscrolls`
   redirect to it. Schema identifiers keep their original
   `patternity.github.io/engiscrolls/schemas/` URLs, which the redirect still
   resolves.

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

- **GitHub outage during intake.** Every intake run, triggered by any new
  command, also recovers unanswered commands younger than 24 hours and then
  cleans the Issue. The schedule (minutes 7 and 37) is only a backstop:
  GitHub runs schedules on a best-effort basis and drops many of them.
  `workflow_dispatch` runs the same maintenance on demand. Delivery resumes
  idempotently from the deterministic branch.
- **Search outage.** Direct links and pinned agent commands keep working.
- **Snapshot not renewed.** Clients accept a snapshot for up to 7 days. After
  that, online installs stop until it is renewed (offline cached use
  continues). Run `Renew trust snapshot 2` manually.
- **Issuer key compromise.** Suspend issuance with
  `{"action":"suspend",...,"issuance":true}` per affected repository, or
  remove the key from `v31-content.json` and re-delegate (root). Revoke the
  certificates issued during the exposure by certificate ID.

## Migration and pilot (completed)

- **Pilot.** Two pilot scrolls on real GitHub went through the first version,
  an update, a suspension, the lifting of a suspension and a revocation. No
  maintainer acted. The pilot repositories were deleted afterwards.
- **Migration.** The five scrolls of the retired registry were certified from
  their existing signed commits on 2026-12-22. The superseded revisions were
  not migrated.
- **Retired addresses.** `#/scroll/<owner>/<id>` and the static
  `scroll/<owner>/<id>/` pages of those five scrolls forward to their 3.1 pages
  (`src/legacy-addresses.ts`).

## Rollback

- **Stop new certificates.** Unset `ENGISCROLLS_V31_INTAKE`. Certificates
  already merged stay valid in authors' repositories.
- **Withdraw trust in everything issued.** Remove the automated key from
  `v31-content.json` and re-delegate with the root.
- **Site regression.** Revert the offending commit on main; Pages redeploys.
