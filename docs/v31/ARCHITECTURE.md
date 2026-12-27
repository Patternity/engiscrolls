# EngiScrolls 3.1 architecture

Status: in production since 2026-12-22. It replaced the registry and the 3.0
certification design, which were removed. Since 3.2, the catalog discovers
packages through a public issuance log and a derived catalog index, with
GitHub Search as the fallback: see `docs/v32/ARCHITECTURE.md`. Since 3.3, the
author's commit signature is optional and the authorized request alone names
the commit (policy `automated-v2`): see `docs/v33/ARCHITECTURE.md`.
Everything else in this document still applies.

## Principle

The platform certifies and then forgets. An author's repository holds the
source, the certificate and the history. Patternity runs four pieces:

- a stateless decision in trusted CI;
- a GitHub App that opens one pull request;
- a signed trust snapshot with keys and targeted restrictions only;
- a static site that searches GitHub.

No person approves routine requests. There is no registry, catalog, star list,
per-repository Issue, installation enumeration or waiting window.

## Flow

1. The author commits **A** on the default branch. Since 3.3, signing it
   (`git commit -S`) is optional.
2. Submit resolves the repository by URL and shows the exact command
   `/certify OWNER/REPO A ROOT REPOSITORY_ID OWNER_ID`. The author posts it
   once as a comment in the single intake Issue of `Patternity/engiscrolls`.
3. `certification-intake.yml` runs four isolated jobs:
   - `screen` (Issues read): strict single-line parse, rate limits
     (5 per sender, 3 per target per hour, counted from commands and status
     replies), 24-hour TTL, replay and
     cancellation checks. No secrets.
   - `authorize` (App key only): mints an installation token restricted to the
     target repository with Metadata read, then reads the requester's role.
     Only the owner or a repository administrator may request.
   - `sign` (issuer key only, no GitHub write token): repeats every check of
     the decision, then signs Certificate 2 and verifies it through the public
     verifier before releasing it.
   - `deliver` (App key, intake reply): mints a token for exactly one
     repository with Contents write, Pull requests write and Metadata read.
     It re-reads the requester's role, re-reads the fresh trust snapshot and
     writes `ENGISCROLL.cert.json` on the deterministic branch
     `engiscroll/certify-<sha12>[-<roothash8>]`. It opens one pull request
     and checks that the diff is exactly that one file. Repeating the run is
     idempotent: an existing branch, pull request or published certificate
     for the same business key is reused.
4. The author merges the pull request. This creates commit **B**, which holds
   the certificate for **A**. The certificate is discoverable once B is on the
   default branch and the repository carries the `engiscroll` topic.
5. The site queries GitHub Search, reads each candidate's certificate from
   raw content and verifies it in the browser. Copy for Agent pins B and the
   certificate's SHA-256.
6. The agent client verifies fresh trust and the certificate at B. It
   downloads the codeload archive of A once and installs only files whose
   bytes match the signed inventory.

The issuer signs A before anything is written anywhere. The first repository
write by the App is the point of issuance. Every failure before it leaves no
trace except a short-lived status reply.

## Decision (policy `automated-v1`)

Inputs come only from GitHub's API for the numeric repository ID:

- **Repository:** public, not archived or disabled, owner ID unchanged.
- **Commit:** A is part of the default branch history. Under
  `automated-v1`, its OpenPGP signature verifies against a key registered on
  the requester's GitHub account. Since 3.3, a commit without such a signature
  is certified under `automated-v2`, which records no signer.
- **Tree:** the recursive tree is not truncated. The package contains no
  symlinks, submodules or special modes.
- **Archive:** one codeload zip of A. Every package entry's git blob ID must
  equal the tree's blob ID, otherwise the result is `retry`.
- **Validation:** `validatePackage` (schemas, entrypoints, limits, text
  safety) and `checkAuthorship`.
- **Screening:** credential collection and instruction override block. Other
  signals become signed `warnings` that the site and the client show.
- **Restrictions:** active suspensions or rejections from the fresh trust
  snapshot deny issuance.

The same policy applies to `general` and `agent-only`. Audience only routes
the card to the matching catalog mode. Agent-only no longer needs a publisher
grant.

## Formats

### Certificate 2 (`ENGISCROLL.cert.json` at the package root)

The envelope `{message, signature, manifest, inventory}` contains:

- `message`: `base64("EngiScroll Certificate 2\n" + canonical(payload) + "\n")`;
- `signature`: a detached OpenPGP signature of those bytes;
- `manifest`: the exact `scroll.json` bytes (base64);
- `inventory`: canonical JSON of `[{path, size, sha256}]` (base64).

The payload binds the following fields (schema in
`schemas/certificate/2/schema.json`):

- `repositoryId`, `ownerId`, `packageRoot` and `revision` (A);
- `scrollId`, `release`, `manifestVersion`, `audience` and `authorship`, all
  equal to the manifest;
- `manifestSha256` and `inventorySha256`;
- `issuer`, `issuedAt` and `certificateId`;
- `policy`, `decision: automated` and `level: automated-validation`;
- `requesterId`, `signerId` (only under `automated-v1`) and `warnings`.

Verifiers recompute both hashes. They reject a manifest that disagrees with
the payload, a non-canonical inventory, case-colliding paths and an inventory
that lists the certificate itself.

### Trust Snapshot 2 (`v31-snapshot.json` in the trust repository)

Domain `EngiScroll Trust Snapshot 2\n`. The snapshot holds:

- `keys` (issuer keys with `levels`, `formats` and a validity window);
- `revokedCertificates` and `revokedRevisions`;
- `suspensions` (repository, optional root or revision, `issuance` and/or
  `display`, expiry);
- `rejections` (intake request ID, expiry).

It never holds a list of issued certificates. The delegated snapshot key signs
it daily and it expires after 7 days. The offline root signs a delegation
(`EngiScroll Trust Delegation 1`, at most 400 days) that pins
`authority = sha256(canonical({keys}))`. A snapshot can therefore change
restrictions without the root, but cannot add or alter a key. Clients enforce
a monotonic `sequence` and never forget a revocation.

## What is kept, replaced and compatible

| Area | 3.0 | 3.1 |
| --- | --- | --- |
| Approval | Maintainer decision comment | Automated policy `automated-v1`; moderation by exception |
| Record of issuance | Certification Issue per repository | None. The certificate lives only in the author's repository |
| Discovery | Stars of the certifier account | GitHub Search `topic:engiscroll`, verified in the browser |
| Certificate | Certificate 1, own commit | Certificate 2, signs A, stored in B |
| Rollback protection | Issue history | Per-client `latest.json`; explicit pins are reported as `historical` |
| Trust | Trust Snapshot 1 | Trust Snapshot 2 (same root, same snapshot key, new issuer key) |
| Agent-only | Publisher grant | Same policy as general |
| Registry, catalog.json, community index | Frozen | Removed; retired scroll addresses forward to 3.1 pages |

Unchanged: the package format (manifest 2.0.0/2.1.0, requirements 1.0.0),
`validatePackage`, the local package store and the OpenPGP root.

## Guarantees and their limits

- **Integrity.** A certificate proves that the issuer key accepted these
  exact file bytes at A, from this repository ID and owner ID. A key that is
  not delegated for `automated-validation` and format 2 cannot produce a
  valid certificate.
- **Level.** Automated Validation does not establish correctness, safety,
  originality or authorship. Every surface says so.
- **Rollback.** The author controls which certified version is current, by
  merging or reverting the certificate file. A client that already accepted
  a newer certificate refuses a silent downgrade. A fresh client cannot detect
  a downgrade to an older, unrevoked certificate. Security-relevant
  downgrades are blocked by revoking the older certificate or revision.
- **Revocation latency.** A moderation run publishes the next snapshot at
  once. Online clients see it after the raw CDN cache (about 5 minutes). The
  browser keeps one snapshot per page session. An offline client can keep
  using an already installed package and reports its freshness as of the last
  snapshot. An expired snapshot never authorizes a new installation.
- **Discovery.** Search is noisy and anyone can add the topic. Unverified
  candidates are skipped and counted. Ordering uses GitHub repository stars,
  which the platform does not control. A repository that removes the topic
  stays valid through direct links and Copy for Agent.
- **Availability.** If Search fails, direct links (`#/s/<repositoryId>`) and
  pinned agent commands still work. If the API fails, a cached package and
  offline verification still work. The platform holds no runtime state.
