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
   Write the JSON array to a private fixture directory. The trusted legacy
   replay emits screening notes before the JSON array. The migration pilot
   command consumes only the array.
7. Run `npx tsx scripts/v3/migration-pilot.ts <payloads> <freeze> <pilot-output>`.
   Confirm all ten revisions and identities. Never submit the pilot root,
   keys or certificates for public registration.

## Administrative actions after audit

1. Provision an offline OpenPGP trust root and separate scoped issuer and
   delegation signing keys. Pin the root outside candidate repositories.
   Host its signed trust envelope on the protected trust endpoint and
   configure `ENGISCROLLS_V3_PUBLIC_ROOT` with fingerprint, armored public
   key, snapshot URL and independently approved minimum sequence. Set an
   interval at most seven days. Raise the pinned sequence with each
   accepted production checkpoint to preserve a rollback floor after
   Actions cache loss. Replace the root only through a separately approved
   out-of-band provisioning step. Rotate ordinary issuer keys in a signed
   checkpoint and leave revoked public key tombstones present.
2. Run the exact legacy replay once for the production migration. Select
   the trusted production issuer name. Sign only reviewed payloads with
   the issuer key, using the local GnuPG signing command. Transfer
   envelopes through the source owner and run `cli.ts install` in the
   matching signed author worktree with fresh trust. Place historical
   records as history and the current record in the current slot. Add
   `ngiscroll` in the authorized source repositories. Leave product
   repositories alone. Updates thereafter use Issues and author repositories.
3. Approve the revised Onboarding and certify its exact new source
   revision using the ordinary Issue flow. The resulting build emits
   `certified-onboarding.json`. Legacy clients retain `onboarding.json`.
4. Freeze the last good legacy catalog and all ten compatibility archives.
   Zip paths relative to the freeze root. Attach it as `legacy.zip` to an
   explicitly authorized release tagged `engiscrolls-legacy-freeze` and
   pin SHA-256 of both the ZIP and original `catalog.json` in
   `ENGISCROLLS_LEGACY_ZIP_SHA256` and `ENGISCROLLS_LEGACY_CATALOG_SHA256`.
5. Run the v3 build locally with the same trust root, frozen compatibility
   input and fresh indexing state. Confirm identity equivalence, all
   legacy archive hashes, public links and certified agent commands.
   The first-cutover build refuses projection unless all frozen active IDs
   are present. Keep the staging output and previous successful Pages
   workflow run ID.
6. After owner approval, set `ENGISCROLLS_ARCHITECTURE=v3`, dispatch
   `certification-release.yml` on protected main, and compare the public
   site and agent-facing links to staging. Set
   `ENGISCROLLS_V3_FIRST_CUTOVER=no` after acceptance so later revoked or
   retired IDs can leave the new index without invalidating the old
   historical archive links.

## Roll back without changing data

Unset `ENGISCROLLS_ARCHITECTURE` and dispatch the legacy Pages workflow
on protected main. Do not remove the frozen release, author certificates,
trust records or existing historic revisions. The old publisher once again
runs the legacy validation path. If current upstream problems cause its
known fail-closed reconstruction to stop, serve the previously retained
audited static artifact through the protected deployment process. Do not
substitute mutable repository contents or amend the Git history.
