# Repository certification release and rollback

Production stays on the legacy publisher until the repository variable
`ENGISCROLLS_ARCHITECTURE` is set to `v3` after independent audit and
owner approval. No scheduled v3 workflow writes to author repositories or
holds signing keys. The Pages build and deploy jobs retain separate
permissions, and use the existing protected Pages environment.

## Repeat the isolated gates

1. Run `npm ci --ignore-scripts`, `npm test` and `npx tsc --noEmit`.
2. Run `bash scripts/v3/preview.sh /tmp/engiscroll-v3-preview`, serve the
   directory with a local static server, and run Playwright with
   `ENGISCROLLS_CERTIFIED_PREVIEW=1` and `--grep 'pilot certified'`.
   The optional preview workflow builds the same isolated Pages artifact.
3. For the compatibility suite build with `VITE_CERTIFIED_CATALOG=0`,
   mirror the known published package assets with
   `npx tsx tests/prepare-frontend-demo.ts <output>`, serve the output,
   and run the entire Playwright suite with `ENGISCROLLS_EXPECT_AUTHORING=1`.
4. Run `npx tsx scripts/v3/benchmark-chain.ts` for the four synthetic sizes.
5. Freeze published compatibility data with
   `npx tsx scripts/v3/freeze-legacy.ts <clean-directory>`. This validates
   every pinned public archive and inventory before freezing it.
6. In a clone containing full protected main history, start an
   authenticated read-only session and run
   `npx tsx scripts/v3/cli.ts prepare-migration <verified-main-SHA> migration-pilot`.
   Add an ISSUES_JSON argument when certification Issues exist.
   Write the JSON array to a private fixture directory. The trusted legacy
   replay emits screening notes before the JSON array. The migration pilot
   command consumes only the array.
7. Run `npx tsx scripts/v3/migration-pilot.ts <payloads> <freeze> <pilot-output>`.
   Confirm all ten revisions and identities. Never submit the pilot root,
   keys or certificates for public registration.

## Administrative actions after audit

1. Provision an offline OpenPGP trust root and an online snapshot key. Sign a
   delegation with `cli.ts sign-trust-delegation`. Pin `authority`, the
   `trustAuthority` digest of the issuer keys and the certification account, in
   the delegation. The snapshot is hosted in `patternity-certifier/engiscrolls-trust`.
   That repository's daily `Renew trust snapshot` workflow holds only the online
   key, in encrypted secrets. It signs a seven-day snapshot and publishes it only
   after verification against the pinned root. Changing issuer keys or the
   certification account requires a new root-signed delegation.
   Commit `scripts/trust/v3-root.json` (fingerprint, armored public key,
   snapshot URL, minimum sequence) in a reviewed, signed PR. Set
   `ENGISCROLLS_V3_MINIMUM_SEQUENCE` to the latest accepted sequence after each
   checkpoint. Rotate issuer keys in signed snapshots and keep revoked key
   tombstones.
2. Create the Patternity certification service account. Record its numeric ID
   as `certifierAccountId` in the snapshot. Keep its token only with the
   operator who runs `announce`.
3. As the certification account, open one certification Issue per source
   repository titled `EngiScrolls certification: <repositoryId>`. Only that
   Issue counts as the repository's history. Run the legacy replay once:
   `cli.ts prepare-migration <SHA> <issuer> ISSUES_JSON`, where ISSUES_JSON maps
   repository IDs to Issue numbers. Sign the payloads with
   `cli.ts sign-migration PAYLOADS <SHA> ISSUES_JSON <issuer-fpr>`. New
   decisions use `cli.ts sign PAYLOAD FPR [pinned online STATE]`, which
   re-verifies the source and decision before signing.
4. Transfer envelopes to the source owner. The owner runs `cli.ts install` in
   the signed author worktree with fresh trust, then pushes the certificate
   commit. Only after placement, run
   `ENGISCROLLS_CERTIFIER_TOKEN=... cli.ts announce CERTIFICATE pinned online STATE`.
   It records issuance in the Issue and stars the repository. Add the
   `engiscroll` topic for public discovery. Leave product repositories alone.
5. Approve the revised Onboarding and certify its exact new source revision
   using the ordinary Issue flow. The build emits `certified-onboarding.json`.
   Legacy clients keep `onboarding.json`.
6. Freeze the last good legacy catalog and all ten compatibility archives.
   Zip paths relative to the freeze root. Attach the result as `legacy.zip` to
   an explicitly authorized release tagged `engiscrolls-legacy-freeze`. Pin
   the SHA-256 of the ZIP and the original `catalog.json` in
   `ENGISCROLLS_LEGACY_ZIP_SHA256` and `ENGISCROLLS_LEGACY_CATALOG_SHA256`.
7. Run the v3 build locally with the same root and frozen input. Confirm
   identities, legacy archive hashes, public links, agent commands and the
   community snapshot. The first-cutover build refuses projection unless
   every frozen active ID is present. Per-repository failures appear as
   diagnostics and do not stop the build.
8. After owner approval, set `ENGISCROLLS_ARCHITECTURE=v3`, dispatch
   `certification-release.yml` on protected main, and compare with staging.
   After acceptance, set `ENGISCROLLS_V3_FIRST_CUTOVER=no`.

## Routine certification

The `Certify pending decisions` workflow in `patternity-certifier/engiscrolls-trust`
runs every ten minutes with the issuer key and the certification account
token from encrypted secrets:

1. For each `Certification request: <URL>` Issue, it opens the canonical Issue.
2. For every unedited maintainer decision comment without an issuance record,
   it re-verifies the source signature, package and decision, signs the
   certificate, records it with the embedded envelope and stars the
   repository.

Failures are reported as a comment. Routine certification therefore needs
only the maintainer's decision comment on GitHub: no local command, no key
unlock and no author placement.

## Roll back without changing data

Unset `ENGISCROLLS_ARCHITECTURE` and dispatch the legacy Pages workflow
on protected main. Do not remove the frozen release, author certificates,
trust records or existing historic revisions. The old publisher once again
runs the legacy validation path. If current upstream problems cause its
known fail-closed reconstruction to stop, serve the previously retained
audited static artifact through the protected deployment process. Do not
substitute mutable repository contents or amend the Git history.
