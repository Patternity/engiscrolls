# EngiScrolls 3.2 architecture: discovery index

Status: **stage 1 implemented** (2026-12-24); rollout steps are listed under
Rollout. The 3.1 documents in `docs/v31/` remain authoritative for everything
3.2 does not change.

3.2 changes one thing: how the catalog finds certified EngiScrolls. Trust,
certificates, intake, delivery and the agent client stay as in 3.1.

## Why

In 3.1, each visitor's browser discovers EngiScrolls through GitHub Search.
On the current main:

- **Hard ceiling.** The catalog stops at 1,000 candidates, because Search
  serves no more results per query (`src/useCatalog.ts`).
- **Partial filters.** Filters, text search and sorting work only on the
  cards already loaded (`src/main.tsx`, `src/catalog.ts`). The catalog loads
  5 pages of 24 on its own. Above 120 candidates, a filter result is silently
  incomplete.
- **Rate limits.** A visit costs up to 5 Search requests, plus 2 raw requests
  per candidate. Anonymous Search allows 10 requests per minute per IP, so
  visitors behind a shared address (mobile carrier, office) hit the limit
  first.
- **Topic spam.** Anyone can add the `engiscroll` topic. Topic-only
  repositories take places among the 1,000 and cost requests.
- **Root only.** The catalog reads certificates at the repository root only.
  A package in a subdirectory is reachable only by a direct link.

## Principle: what changes from 3.1

3.1 certifies and then forgets. It keeps no list of issued certificates and
zero permanent records per scroll.

3.2 keeps trust exactly where it is and adds memory for discovery only:

- **Issuance log.** A public, append-only log holds one line per issued
  certificate. Every line contains only identifiers that are already public
  in the author's certificate pull request.
- **Catalog index.** The index is derived from the log and from GitHub, and it
  is a cache. It can omit a scroll or be late. It cannot add a scroll or
  change what a card says: the browser still verifies every displayed
  certificate against the trust snapshot. A lost index is rebuilt from the
  log.
- **The log must be kept.** It is the one piece of state that cannot be lost.
  Search cannot rebuild it beyond 1,000 results, and intake status replies
  are deleted after 24 hours.

The following stay as in 3.1:

- Certificate 2 and Trust Snapshot 2;
- the intake and its policies (`automated-v1`, and since 3.3 `automated-v2`);
- delivery by pull request;
- direct pages (`#/s/<repositoryId>`), Copy for Agent and the agent client;
- the package formats.

## Components

| Piece | Location | Written by | Credential |
| --- | --- | --- | --- |
| Issuance log | `Patternity/engiscrolls-index`, `log/` on `master` | The intake `deliver` job, before the first write to the author's repository | App installation token for that one repository, Contents write |
| Reconciler | Workflow in `engiscrolls-index`, running code from a reviewed `engiscrolls` revision | Builds the catalog index | Workflow token: Contents read, Pages write. GraphQL reads use the same token |
| Catalog index | Pages site of `engiscrolls-index` at `https://api.engiscrolls.dev/v1/` | The reconciler | None |
| Site | `https://engiscrolls.dev` | Unchanged | None |

The log gets its own repository for two reasons:

- `main` of `Patternity/engiscrolls` is protected: signed commits, a required
  check, and rules that apply to administrators too. No job should hold a
  write credential for it.
- Generated data inside the site's Pages artifact would redeploy the whole
  site on every star change.

The trust repository already follows the same pattern. Workflow templates go
in `docs/v32/index-repo/` and pin `ENGISCROLLS_REVISION` to a reviewed main
SHA, like `docs/v31/trust-repo/`.

## Issuance log

### Format

The log is a set of files `log/YYYY-MM.jsonl`, one per UTC month of
`issuedAt`, with one JSON object per line:

```json
{"certificateId":"…","certificateSha256":"…","repositoryId":1496461643,"repositoryNodeId":"R_…","ownerId":249921293,"packageRoot":".","revision":"<A>","scrollId":"engineering-scroll-authoring","release":"2.4.1","audience":"general","issuedAt":"2026-12-23T10:00:00.000Z"}
```

- `certificateSha256` is the SHA-256 of the exact envelope bytes that the App
  writes.
- `repositoryNodeId` lets the reconciler query GraphQL by node ID, which
  survives renames.
- Nothing else is logged: no logins, no command text, no requester. The
  certificate payload carries `requesterId`, but the log does not need it.

### Writing: log before issuance

1. The `deliver` job appends the line after signing. This happens before the
   App's first write to the author's repository, so the log entry becomes part
   of issuance. This follows Certificate Transparency, which logs a
   precertificate before the certificate exists.
2. If the append fails, delivery stops and posts no status reply. The next
   intake run recovers the command through the existing 24-hour recovery.
3. If delivery fails after the append, the log holds a certificate that never
   reached a repository. The reconciler never finds it on a default branch,
   so it is never listed.
4. Appends are idempotent by `certificateId`. Intake runs are serialized
   (`concurrency: certification-intake`), so appends never race.

Credentials:

- The App already has Contents write permission. The job mints a second token
  with `repository_ids: [<index repository>]` and `contents: write`, using the
  checks in the existing `repositoryToken`.
- The App's permissions do not change. The owner adds the index repository to
  the Patternity installation.
- A ruleset on `master` blocks force pushes and deletion, and lets only the
  App update the branch. In practice the history stays append-only, and the
  reconciler's workflow token cannot touch the log.

### Backfill

Certificates issued before the log are seeded once from the 3.1 Search path:
every certificate it currently finds on a default branch. Seeded lines carry
`"backfill": true`.

### Audit

- Anyone can check that a certificate they see appears in the log.
- A valid certificate that is missing from the log means the issuer key
  signed outside the intake. The reconciler reports such certificates. It
  meets them when a logged repository later carries an unlogged certificate.
- A weekly monitor run compares the 3.1 Search results with the log.
- 3.2 reports unlogged certificates and does not hide them (decision 2).

## Reconciler

It runs on three triggers:

- a push to `log/`, for a new issuance;
- a schedule every 10 minutes, off the top of the hour (`3-59/10 * * * *`);
- `workflow_dispatch`.

Each run:

1. **Load.** Fetch the previous index from its public URL as a cache, and the
   fresh trust snapshot. Runs keep no other state. A missing index means a
   full rebuild.
2. **Group.** Read the log and group entries by `(repositoryId, packageRoot)`.
3. **Query GraphQL** in batches of 100 repositories, with one aliased
   `node(id:)` per repository. Each node returns:
   - `databaseId`, the owner's `databaseId` and `nameWithOwner`;
   - `isPrivate` and `stargazerCount`;
   - the default branch name and its head commit `oid`;
   - its topics;
   - for each package root, `object(expression: "HEAD:<root>/ENGISCROLL.cert.json") { ... on Blob { oid } }`.
4. **Verify.** For each package whose certificate blob `oid` is new or
   changed:
   - read the certificate and `requirements.json` from raw at that head
     commit;
   - verify the certificate with the same `verifyCertificate` the site uses,
     in `display` mode;
   - check the requirements bytes against the signed inventory.

   An unchanged certificate blob reuses the previous entry while the trust
   key set is unchanged (`trustAuthority`); a new key set verifies everything
   again. Restrictions from the fresh snapshot are re-applied to every entry
   on every run. This is a local check and costs no requests. A transient
   read failure keeps the last verified entry until the next run.
5. **List.** A package is listed when all of the following hold:
   - the repository is public and its owner ID still matches;
   - it carries the `engiscroll` topic, which remains the author's consent to
     listing, as in 3.1;
   - its default branch holds a certificate that verifies against fresh trust
     and is not restricted for display.
6. **Publish.** Write `catalog.json`, compare it with the previous index, and
   deploy Pages only when something changed, or when the published index is
   older than 2 hours. The site treats an index older than 6 hours as stale.

### Budget

- **GraphQL.**
  - A batch of 100 costs about 1 to 2 points, the topics connection included.
  - The workflow token allows 1,000 points per hour per repository. At 6 runs
    per hour, a full pass per run covers about 8,000 packages.
  - Beyond that, each run checks pending entries (logged but not yet listed)
    and a rotating slice of the rest. Alternatively, it uses an App
    installation token: 5,000 points per hour plus 50 per repository, at most
    12,500.
- **raw.** 2 requests per changed package. Raw downloads do not count
  against the API limit.
- **Secondary limit.** GitHub allows 2,000 points per minute. One serialized
  run cannot reach it.

### Latency

- A scroll appears after the author merges the certificate pull request, not
  at issuance.
- After the merge, three delays add up:
  - the next reconciler run, every 10 minutes (GitHub delays scheduled runs
    under load and drops some);
  - the Pages deployment, about 1 minute;
  - the Pages cache (`max-age=600`).
- Expect 10 to 30 minutes. Removing the topic or the certificate takes
  effect on the same timeline.
- Revocations and suspensions do not wait: the browser applies the fresh
  trust snapshot to every displayed card.

### Keep-alive

GitHub disables scheduled workflows in a public repository after 60 days
without activity, so a quiet period without issuance would stop
reconciliation. Two measures cover it:

- The reconciler pushes a weekly heartbeat commit to a separate `heartbeat`
  branch. The ruleset keeps that token away from `master`.
- The site falls back to Search when the index is stale (see Site).

The pilot must confirm that a push to a non-default branch counts as activity.

## Catalog index (API v1)

### Address

The base URL is `https://api.engiscrolls.dev/v1/`. It is served by the Pages
site of `engiscrolls-index` under the custom domain `api.engiscrolls.dev`:

- it needs one CNAME record, which the owner manages;
- the organization's domain verification covers the subdomain;
- later, a server can take over the same hostname through a DNS change,
  without a site release.

The site reads the base URL from the build variable
`VITE_ENGISCROLLS_INDEX_URL`.

### `catalog.json`

```json
{
  "format": "engiscrolls-catalog",
  "version": 1,
  "generatedAt": "2026-12-24T12:03:00.000Z",
  "trustSequence": 57,
  "trustAuthority": "<SHA-256 of the trust key set>",
  "logEntries": 7,
  "entries": [{
    "repositoryId": 1496461643, "ownerId": 249921293, "fullName": "Patternity/engineering-scroll-authoring",
    "packageRoot": ".", "defaultBranch": "main", "stars": 12,
    "certificateCommit": "<head commit when checked>", "certificateSha256": "…", "certificateBlob": "<git blob ID>",
    "certificateId": "…", "revision": "<A>",
    "meta": { "id": "…", "title": "…", "summary": "…", "version": "…", "type": "…", "categories": [], "tags": [],
      "platforms": [], "difficulty": "…", "audience": "general", "authorship": "…", "authors": [], "license": "…",
      "ownerLogin": "…", "createdAt": "…", "issuedAt": "…" }
  }]
}
```

- Entries are sorted by stars, then by `issuedAt`.
- The schema lives in `schemas/catalog/1/schema.json`. The site rejects a
  document that does not validate.
- One entry takes about 1.2 KB in the first live index (5 packages), so
  5,000 packages make about 6 MB before compression.
- Agents may read the same document. It includes `agent-only` entries with
  their audience.

### Versioning

`/v1/` changes only by adding fields. A breaking change publishes `/v2/`
alongside it. `/v1/` stays published until no supported site release reads
it.

## Site

- **Loading.** `useCatalog` loads `catalog.json` once, instead of Search
  pages.
- **Filtering.** Filters, text search, sorting and facet counts run over all
  entries, using the index metadata.
- **Verification.** A card is shown only after the browser verifies it, as in
  3.1. It does this for the entries in view, 24 at a time:
  1. fetch the certificate from raw at `certificateCommit`;
  2. check `certificateSha256`;
  3. verify the certificate against fresh trust;
  4. build the card from the signed manifest and the hash-checked
     `requirements.json`.
- **Mismatch.** A verified card can differ from its index entry, for example
  with another release. The site then shows the verified card if it still
  matches the filters, and otherwise skips it and counts it as skipped. A
  card that fails a check is skipped and counted the same way.
- **What the index can do.** It can omit or delay a scroll. It cannot add one
  or change what a card says.
- **Fallback.** The site falls back to the 3.1 Search path and says so in
  three cases:
  - the index is unreachable;
  - it fails its schema;
  - its `generatedAt` is older than 6 hours.
- **Subdirectories.** Packages in subdirectories become listable, because the
  index knows their root.
- **Not affected.** Direct pages, Copy for Agent and the agent client never
  read the index.

Requests per catalog visit:

| | 3.1 | 3.2 |
| --- | --- | --- |
| Search API | Up to 5 | 0 |
| Index | None | 1 (Pages) |
| raw | 1 for trust, plus 2 per candidate | 1 for trust, plus 2 per displayed card |
| Filters see | Loaded candidates (120 by default) | Every listed package |

## Growth stages

| Stage | Packages | Index | Search and filters | Limits and notes |
| --- | --- | --- | --- | --- |
| 1 (implemented) | Up to about 5,000 | One `catalog.json`: about 6 MB before compression at 5,000 | In the browser, over every entry | One full GraphQL pass per run up to about 8,000 |
| 2 | About 5,000–50,000 | Sharded: `catalog/meta.json` (counts, shard list), pages by stars, per-facet lists, a text index sharded by prefix | The browser loads only the shards it needs | Rotating reconciliation or an App token. Pages' 1 GB site size and 10-minute deployment are the ceiling |
| 3 | 100,000 and more | A server at `api.engiscrolls.dev`: database, search engine, App webhooks (`push`, `pull_request`) for near real-time updates | On the server | Keeps `/v1/catalog.json` for older sites. Still a cache: browsers keep verifying certificates |

## Changes to the 3.1 documents

- **ARCHITECTURE:** discovery now points here. The trust snapshot still never
  holds a list of issued certificates; the issuance log does, separately.
- **RESULTS:** "Platform records per scroll" gains "Issuance log line:
  permanent, public, identifiers only".
- **POLICY:** unchanged.

## Code

| Piece | Location |
| --- | --- |
| Formats and checks (log line, catalog) | `src/v32/catalog-index.ts`, `schemas/issuance-log/1/`, `schemas/catalog/1/` |
| Log append before delivery | `scripts/v32/log.ts`, called through `deliver({ recordIssuance })` |
| Reconciler and GraphQL query | `scripts/v32/reconcile.ts` |
| Commands `reconcile` and `backfill` | `scripts/v32/cli.ts` |
| Site loading and per-card verification | `src/v32/site-index.ts`, `src/useCatalog.ts` |
| Index repository workflows and README | `docs/v32/index-repo/` |

`copyForAgent` now reads commit B by repository ID
(`/repositories/<id>/commits/HEAD`) and refuses a card whose repository name
GitHub does not confirm. A scroll page opened from an index card resolves the
repository by ID again instead of trusting the index name.

## Rollout

1. Merge the implementation. The site starts using the index as soon as
   `https://api.engiscrolls.dev/v1/catalog.json` answers; until then it falls
   back to Search, as today.
2. Create the public repository `Patternity/engiscrolls-index` (default branch
   `master`) with the README, the backfilled log and both workflows, with
   `ENGISCROLLS_REVISION` set to the merged main SHA.
3. Pages: source GitHub Actions, custom domain `api.engiscrolls.dev`, HTTPS
   once the certificate is issued. DNS: the CNAME record `api` →
   `patternity.github.io.` (owner).
4. Ruleset on `master`: block force pushes and deletion; restrict updates to
   the EngiScrolls App and organization administrators.
5. Owner: add the repository to the App installation (Repository access →
   Select repositories). Only an organization owner can do this, in the web
   interface.
6. Set the variable `ENGISCROLLS_INDEX_REPOSITORY_ID` in
   `Patternity/engiscrolls`. From then on, delivery logs every certificate
   first.

## Verification

- `tests/v32-index.test.ts` runs on the simulated GitHub, including its
  GraphQL reads:
  - the log line is written before the author's repository and is
    idempotent;
  - the scroll is listed only after the merge;
  - a package below the root is listed;
  - removing the topic delists;
  - an unlogged certificate is reported;
  - a failed append or a missing App installation stops delivery with no
    branch or pull request;
  - a revocation and a repository that turns private drop out;
  - forged entries (title, digest, another repository's identity, another
    commit, a wrong repository name for Copy for Agent) never display;
  - the JSON Schemas agree with the parsers;
  - discovery code never enumerates installations, stars lists or Issues.
- `tests/v32.browser.ts`:
  - with 82 listed scrolls, only the 60 on screen are verified, and search
    finds an entry that was never on screen;
  - a forged title never appears and a mismatched certificate is skipped;
  - a stale index falls back to Search;
  - an index card's page resolves the repository by ID.
- Against real GitHub on 2026-12-24, `backfill` found the 5 certified
  packages and `reconcile` listed all 5 through one GraphQL query. A second
  run reused all 5 and had nothing to publish.

## Decisions

1. **Hostname** (2026-12-24): `api.engiscrolls.dev`. The owner added the
   CNAME record `api` → `patternity.github.io.`.
2. **Unlogged certificates** (2026-12-24): reported, not hidden, in 3.2.
3. **Listing consent** (2026-12-24): the `engiscroll` topic stays the
   author's consent to listing.
