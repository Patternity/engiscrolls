# EngiScrolls 3.1 results and measurements

> Record of the pre-release verification and the real GitHub pilot (2026-12-22). Test counts and bundle sizes refer to that point; the registry-era code they mention has since been removed.

Base: `Patternity/engiscrolls` main `f3d472f`. All 3.1 work is local and
unpublished. No GitHub App, secret, Issue, comment, certificate or production
change was made. Real GitHub was used read-only.

## Verification

| Check | Where | Result |
| --- | --- | --- |
| `npm test` (legacy, 3.0 and 3.1) | Local | 55/55 pass |
| `tests/v31-flow.test.ts`: end-to-end scenario on the GitHub simulator | Local | Pass |
| `tests/v31-negative.test.ts`: parser, tampering, rollback, expiry, intake, decision and delivery negatives; no re-centralization; schema and parser parity | Local | 5/5 pass |
| `tests/v31.browser.ts` (Chromium, 3.1 build): catalog, direct page, Copy for Agent, audience, Submit, Search rate limit | Local | 2/2 pass |
| Legacy Playwright suite (legacy build) | Local | 18 pass, 8 skipped (as on main) |
| `tsc --noEmit` | Local | Clean |
| Migration dry run, 10 legacy revisions | Real GitHub, read-only | 10/10 eligible; 5/5 current inventories identical to legacy |
| Anonymous browser requests (Search, REST, raw) with CORS | Real GitHub, read-only | All readable; rate-limit headers exposed |
| Anonymous codeload archives of 5 real packages | Real GitHub, read-only | 0 REST calls |

The simulated end-to-end scenario covers:

- **General and agent-only first versions:** a general scroll's first
  version (one PR, a one-file diff, replay without duplicates) and an
  agent-only scroll without any grant.
- **Discovery and consumption:** discovery only after merge; Copy for Agent;
  cold, warm, offline and tampered-cache consumption.
- **Updates:** the old version stays visible until merge, and an old pin
  reports `historical`.
- **Authorization:**
  - an org administrator is accepted;
  - a writer and a stranger are refused, with no write;
  - a role lost between signing and writing leaves no write.
- **Moderation:** reject; revoke (a fixed version keeps working); suspend
  during a race (no write); unsuspend never restores a revocation.
- **Hygiene:** recovery within the TTL; cleanup of the intake Issue.
- **No forbidden calls:** no stars, `issues?creator`, catalog, installation
  listing, Issues #49–53 or maintainer account.

## Request budgets

Consumer client, simulator, per package (`tests/v31/measure.ts`):

| Files | Phase | API (REST) | raw | codeload | Archive bytes |
| --- | --- | --- | --- | --- | --- |
| 8 | cold | 1 | 2 | 1 | 2,237 |
| 8 | warm | 1 | 1 | 0 | 0 |
| 37 | cold | 1 | 2 | 1 | 10,248 |
| 37 | warm | 1 | 1 | 0 | 0 |
| 44 | cold | 1 | 2 | 1 | 12,180 |
| 44 | warm | 1 | 1 | 0 | 0 |
| any | offline | 0 | 0 | 0 | 0 |

The request count does not depend on the file count. A tokenless agent
spends 1 of its 60 REST requests per hour per consumption. 3.0 needed one
REST request per file (37 for Onboarding) and hit the limit.

Real anonymous archive downloads (codeload, 0 REST):

| Package | Files | Archive bytes | Time |
| --- | --- | --- | --- |
| engineering-scroll-authoring 2.1.0 | 37 | 34,094 | 0.52 s |
| ngscroll-ai-collab-micromascot-engine-integration | 12 | 15,650 | 0.58 s |
| expressive-native-ui-design | 34 | 82,113 | 0.88 s |
| linecore-led-games-scroll | 44 | 85,844 | 0.35 s |
| screenglow-hardware-driver-development | 45 | 119,576 | 0.69 s |

Browser, first catalog page of 24 candidates (3 certified, 21 topic-only):

- 1 Search request and 24 raw requests, plus 1 raw request for trust;
- 0 core REST requests;
- Copy for Agent costs 1 REST request (pins the certificate commit B);
- Search allows 10 anonymous requests per minute: one per page of 24.

Real GitHub, anonymous, from a page origin, about 0.5 s per request:

- `topic:engiscroll` returns 0 repositories today, because the topic is new.
  Migration must add it to each repository.
- `api.github.com` exposes `X-RateLimit-*` and `Retry-After` to the page.
- `raw.githubusercontent.com` serves `HEAD/<path>` with CORS, and returns 404
  for a missing certificate.

Bundles (gzip):

- legacy main chunk: 136.60 kB;
- 3.1 main chunk: 136.67 kB (baseline 136.54 kB);
- lazy 3.1 views: 10.58 kB;
- lazy OpenPGP: 133.92 kB (loaded only to verify).

## Platform records per scroll

| Record | Lifetime |
| --- | --- |
| `/certify` comment | Deleted as soon as it is answered |
| Status reply | Deleted after 24 hours |
| Actions run log | Repository log retention (set it to the minimum) |
| Trust snapshot entry | None, unless a moderator acts |
| Registry, catalog, star, Issue, installation list | None |
| Issuance log line (3.2) | Permanent and public; identifiers only |

Permanent per-scroll records at the platform in 3.1: **zero**. Since 3.2,
one public line in the issuance log per certificate. A moderated scroll
gets one restriction entry in the signed snapshot, plus a commit in the trust
repository history.

## Remaining risks

- The App, installation tokens with `repository_ids`, contents, compare and
  pulls ran against a faithful simulator, not real GitHub. The pilot must
  confirm them.
- Only OpenPGP-signed commits are accepted, as before. SSH-signed commits and
  commits signed by GitHub's web flow are rejected with a fix message.
  (Superseded in 3.3: the signature is optional; see `docs/v33/ARCHITECTURE.md`.)
- A fresh client cannot detect a downgrade to an older, unrevoked
  certificate. Revoke a version when a downgrade would matter.
- Search ranking uses GitHub stars, and topic spam increases raw requests
  (one per candidate). Neither affects correctness.
- Raw CDN caching (about 5 minutes) delays visibility of merges and
  revocations for online clients.
- `/certify` comments are public until answered. Command text stays in
  Actions logs for the retention period.
- The sign → deliver handoff uses job outputs, which are limited to 1 MB.
  Each run processes at most 10 requests.
