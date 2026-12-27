# EngiScrolls 3.3: simpler publication and Patternity-owned trust

Status:

- **Stage 1** (publication without a required signature): implemented on
  2026-12-27.
- **Stages 2 and 3** (moving the trust infrastructure and releasing the
  machine account): proposed. Nothing is executed. Each step marked
  **operator** needs a separate confirmation.

3.3 keeps Certificate 2, Trust Snapshot 2, the offline root, the delegated
snapshot key, the issuer key, the intake, the 3.2 issuance log and the agent
client. Nothing here adds a service, an MCP server, a machine account or a
copy of the GitHub API.

## Stage 1. Publication without a required signature

### Problem

3.1 required commit A to carry an OpenPGP signature that verifies against a
key registered on the requester's GitHub account. Agents without a local git
and gpg cannot produce one:

- cloud agents that write through a native GitHub connector (create or update
  file, create branch, open or update a pull request);
- the GitHub web editor;
- merge commits made by GitHub.

Their commits are unsigned or signed by GitHub's web-flow key, so the intake
refused them.

### Decision

The signature becomes optional. What authorizes the source is the request:

- The intake comment is posted from the requester's own GitHub account.
  GitHub authenticates it. The intake accepts it only if it is unedited and
  still present.
- The comment names the exact 40-character SHA, the package root and the
  numeric repository and owner IDs.
- The requester must be the owner or an administrator of the repository. The
  role is checked before signing and again right before the first write, as
  in 3.1.

The one new check replaces what the signature used to guarantee. Commit A
must be part of the history of the default branch: GitHub's compare of the
default branch with A must report `behind` or `identical`.

Without that check, a request could certify a commit that never belonged to
the repository. GitHub serves every commit of a fork network under each
repository name, in the API, the tree and the codeload archive. The
certificate's claim, "these bytes at A, from this repository ID", must stay
true. Only people with write access to the default branch, subject to its
branch rules, can put A there.

### Format: the policy names what authorized the source

The certificate format, the envelope and the issuer key stay the same. The
`policy` field distinguishes two cases, and the intake labels each
certificate with the policy it met:

| Policy | When | `signerId` | Who can verify it |
| --- | --- | --- | --- |
| `automated-v1` | A carries a verified OpenPGP signature of the requester | Required, equals the requester | Every 3.1 and 3.2 client, unchanged |
| `automated-v2` | A has no such signature | Absent | 3.3 clients |

Consequences:

- **Existing certificates** are all `automated-v1` and verify unchanged. No
  certificate is re-issued.
- **Signed requests** still produce exactly a 3.1 certificate, so the
  signature remains a recorded guarantee of origin. Older checkouts of the
  agent client keep verifying them.
- **Older clients** reject an `automated-v2` certificate with "Unsupported
  certificate version, policy or level". They fail closed and work again after
  updating the checkout.
- **Trust needs no change.** Issuer keys are authorized per level and format,
  not per policy, so the existing issuer key signs both. There is no new key,
  no delegation and no root ceremony.
- **Signature failures do not downgrade.** A transient GitHub failure while
  reading the requester's keys is a `retry`, never a silent `automated-v2`.
  A signature by someone other than the requester counts as none.

### One certificate per change

After an author merges the certificate pull request, the head of the default
branch is GitHub's merge commit B. It holds the same package files as A, plus
the certificate. 3.1 rejected B because it was unsigned. 3.3 must not issue a
second certificate for the same files.

If the requested commit already holds a valid certificate for exactly the same
inventory, the result is `certified` (`already-certified`) and nothing is
written. If that certificate is revoked or suspended, the result is `denied`,
so a revocation cannot be laundered by requesting the commit that holds it.
The Submit page also says so before the request, by reading the certificate
at the selected head.

### Surfaces

- The certificate panel shows **Source authorization**:
  - "Revision signed by the requester" (`automated-v1`);
  - "Exact revision named in an authorized request (no author signature)"
    (`automated-v2`).
- The pull request body states the same.
- Submit no longer warns about unsigned or GitHub-made commits.
- README, Contributing, Security, the 3.1 architecture and the policy describe
  both policies.

### Code

- `src/v31/core.ts`: `policies`, optional `signerId`, the field set per
  policy.
- `schemas/certificate/2/schema.json`: the policy enum, and `signerId`
  required under v1 and forbidden under v2.
- `scripts/v31/decide.ts`:
  - the default-branch check;
  - the optional signature;
  - the held-certificate check.
- `src/v31/site.ts`: `certifiedHint` on Submit.

### Verification

`tests/v33-publication.test.ts` publishes as an author with no OpenPGP key:

- files are written as separate API commits;
- the certificate is `automated-v2`;
- the pull request is merged, then the scroll is discovered in the catalog and
  installed by the agent client;
- requesting the merge commit again yields `certified` and no new pull
  request;
- once the certificate is revoked, requesting that commit is `denied`;
- an update merged from a branch is certified from GitHub's merge commit.

`tests/v31-negative.test.ts` covers:

- unsigned and foreign-signed commits give `automated-v2`;
- a commit outside the default branch is refused;
- a key lookup outage is a `retry`;
- a signed commit still gives `automated-v1` with the signer;
- schema and parser agree for both policies.

The browser suite checks the certificate panel for both policies. Mutation
checks: removing any of these breaks at least one test:

- the default-branch check;
- the held-certificate check;
- the transient-failure rethrow;
- the per-policy field set;
- the v1 label.

### Rollout

1. Merge. The site and the intake switch together. The intake runs from
   `main`.
2. Bump `ENGISCROLLS_REVISION` of the reconciler in
   `Patternity/engiscrolls-index`, so the catalog index lists `automated-v2`
   certificates.
3. Publish EngiScroll Onboarding with instructions for cloud agents with
   native GitHub connectors, and certify it.

## Stage 2. Trust infrastructure under Patternity (proposed)

### What the machine account does today

An audit of `patternity-certifier` (user ID 372046868) on GitHub found the
following.

| Item | State | Depends on the account name |
| --- | --- | --- |
| `patternity-certifier/engiscrolls-trust` (repository ID 1506293884, public, `main`) | Holds the published Trust Snapshot 2, its unsigned content and the root's delegation. Its only repository. | Yes, the location |
| Workflow `renew-v31.yml` | Re-signs the snapshot twice a day with the delegated snapshot key. Pushes with the workflow's own `GITHUB_TOKEN`. | Guard `github.repository == 'patternity-certifier/engiscrolls-trust'`, git identity `patternity-certifier` |
| Workflow `moderate.yml` | Applies one moderation action, dispatched by a listed moderator | Same guard and identity |
| Secrets `SNAPSHOT_SIGNING_KEY`, `SNAPSHOT_PASSPHRASE` | The delegated snapshot key (5177B5F3…CF12), readable only by those two workflows | No |
| Variable `ENGISCROLLS_MODERATORS` | Numeric moderator IDs | Only if it lists 372046868 (to check) |
| Pinned root `scripts/trust/v31-root.json` | `snapshotUrl` = `raw.githubusercontent.com/patternity-certifier/engiscrolls-trust/main/v31-snapshot.json` | Yes |
| Users of that URL | Site, intake, 3.2 reconciler (pinned revision), agent client (every checkout), test fixtures | Yes |
| Organization membership, GPG and SSH keys | None | No |
| Stars | 5 scroll repositories, a leftover of 3.0 discovery, unused since 3.1 | Cosmetic |
| GitHub App `engiscrolls-certification` | Owned by the Patternity organization | No |
| Patternity/engiscrolls secrets | App key and issuer key only; the 3.0 `CERTIFIER_TOKEN` was already deleted | No |
| Commits in the trust repository | Authored as `patternity-certifier` with the noreply address of user 372046868 | Attributed to the renamed account |

The cryptography does not depend on the account at all:

- the root, snapshot and issuer keys;
- the delegation, which pins `authority = sha256(canonical({keys}))` and
  expires 2028-01-26;
- the sequence;
- the content.

Only the location of one file and two workflow guards do. Clients keep their
trust state per root fingerprint (`trust-v31/<fingerprint>.json`), not per
URL. A new URL therefore keeps every client's rollback and revocation state.

### Options

| Option | History | Snapshot key | Redirects | Verdict |
| --- | --- | --- | --- | --- |
| **A. Transfer** the repository to `Patternity/engiscrolls-trust` | Kept, with issues (appeals) and the same repository ID | Secrets stay with the repository, as GitHub documents. Nobody handles key material | Not needed with the fallback below | **Recommended** |
| B. New repository plus mirror push of the history | Kept, but issues are lost | Must be re-entered from the operator's offline copy | Not needed | Possible; more manual handling of a secret |
| C. Rotate the snapshot key into a fresh repository | Optional | New key plus a root-signed delegation | Not needed | Not needed: a key rotation without a reason |
| D. Keep the repository, rename nothing | Kept | Unchanged | Not needed | Contradicts stage 3 |

A whole-repository transfer is the simplest safe option. It is one operator
action and keeps the repository ID, history, issues, secrets and the
snapshot sequence. The remaining work is a short workflow edit and one pinned
URL.

### Do not rely on redirects

GitHub redirects a transferred repository until something is created at the
old location. After the rename in stage 3, the old login is free for anyone.
A new owner who creates `patternity-certifier/engiscrolls-trust` replaces the
redirect. The docs do not say whether `raw.githubusercontent.com` follows
transfer redirects.

The snapshot is signed, so a squatter cannot forge trust. They could, however:

- serve an older, still valid snapshot (at most 7 days old) to a client
  without state;
- serve nothing, which makes old clients fail closed.

Therefore:

- **Ordered snapshot locations.** The pinned root gains an optional
  `fallbackSnapshotUrls`. Every client tries `snapshotUrl` first and the
  fallbacks in order, and accepts the first snapshot that fully verifies and
  passes the monotonic check. A wrong or stale location can never lower the
  accepted sequence or drop a revocation, because the pinned root and local
  state decide.
- **During the transition** the primary is the Patternity location and the
  fallback is the current one. Before the transfer the primary returns 404
  and clients use the fallback. After the transfer the primary answers. No
  moment depends on a redirect.
- **The fallback is removed before the rename**, so no client of the current
  code ever asks the old namespace again.

### Plan

Each step has its own check and rollback.

1. **Code: ordered locations.** A PR changes `v31-root.json`, the trust
   loaders of the site and the Node clients, tests and docs.
   - Check: the site and the agent client load trust through the fallback;
     unit and browser tests pass.
   - Rollback: revert the PR. Nothing else has changed.
2. **Reconciler pin.** Bump `ENGISCROLLS_REVISION` in the index repository.
   - Check: the reconcile run is green.
   - Rollback: restore the previous pin.
3. **Operator:** invite `patternity-certifier` to the Patternity
   organization as a member. GitHub allows a transfer only to an
   organization where the account can create repositories.
4. **Operator, as `patternity-certifier`:** transfer
   `engiscrolls-trust` to Patternity under the same name.
   - Check, at once:
     - the bytes at the new location equal the old snapshot (SHA-256);
     - the snapshot verifies against the pinned root;
     - `gh secret list` shows both snapshot secrets;
     - `gh variable list` shows `ENGISCROLLS_MODERATORS`;
     - the site's trust request goes to the new location and returns 200.
   - Rollback: transfer back. Until the rename, the fallback still points at
     the old location.
5. **Trust workflows.** Push `renew-v31.yml` and `moderate.yml` from the
   templates in `docs/v31/trust-repo/` with these changes:
   - the guard `github.repository == 'Patternity/engiscrolls-trust'`;
   - the commit identity of `github-actions[bot]`;
   - the reviewed `ENGISCROLLS_REVISION`.

   Until this lands, scheduled renewals are skipped. The snapshot stays
   valid for 7 days, so this is not urgent, but it is done right after
   step 4.
   - Check: a dispatched renewal publishes sequence N+1, and every client
     accepts it.
   - Rollback: revert the commit.
6. **Repository rules.** Add a ruleset on `main` that blocks deletion and
   force pushes, as the index repository has.
7. **Access.** Remove `patternity-certifier` from the organization, the
   repository collaborators and `ENGISCROLLS_MODERATORS`.
   - Check: its permission on the trust, platform, index and Onboarding
     repositories is `read` or `none`.
8. **Soak.** At least two green scheduled renewals and one intake run at the
   new location.
9. **Code: drop the fallback.** A PR removes the old location from the pinned
   root and from the docs, the templates and the test fixtures. After it,
   the name `patternity-certifier` appears only in history.
   - Rollback: restore the fallback (before the rename only).

Moderation can be tested end to end with a harmless action, such as
rejecting a non-existent request ID for one hour, dispatched by a listed
moderator. That publishes a signed snapshot, so the **operator** decides.

### Clients with pinned old versions

| Client | Location it reads | Effect |
| --- | --- | --- |
| Site | Always the deployed pin | Switches at step 1 |
| Intake | `main` at each run | Switches at step 1 |
| Reconciler | Its pinned revision | Switches at step 2 |
| Agent client, checkout from step 1 on | Patternity first, then fallback | Unaffected |
| Agent client, older checkout | Old location only | Works through the transfer redirect while it exists. After the rename, it fails closed (no new installation) until the checkout is updated. Packages it already installed keep working offline, as of the last snapshot |
| Published scrolls and certificates | Contain no trust URL | Unaffected |

An old checkout can be made to fail never, rather than fail closed. Right
after the rename, the operator registers the freed name as a Patternity-owned
organization, so nobody else can take it. The organization holds a
repository that copies the signed snapshot on a schedule. This keeps the name
out of other hands, but it keeps a dependency on the name outside the code.
Recommendation: reserve the name, because that also prevents impersonation.
Mirror the snapshot only if old checkouts turn out to matter.

## Stage 3. Releasing the account as NATE (proposed)

The operator renames the account only after stage 2, step 9, and after the
checks below pass.

### Before the rename

The account must hold no infrastructure:

- not a member of Patternity;
- not a collaborator on `engiscrolls-trust`, `engiscrolls`,
  `engiscrolls-index` or `engineering-scroll-authoring`;
- not listed in `ENGISCROLLS_MODERATORS`;
- not a manager of the EngiScrolls App;
- its personal access tokens and OAuth authorizations from the 3.0 era are
  revoked;
- the trust repository has no deploy keys or webhooks.

It cannot hold trust key material at all:

- the snapshot key exists only in the trust repository's secrets and the
  operator's offline copy;
- the issuer key exists only in Patternity/engiscrolls secrets;
- the root key is offline.

Optionally, it unstars the five scroll repositories left over from 3.0.

### After the rename

- Its old commits in the trust repository show the new name. Future
  renewals are committed by `github-actions[bot]`.
- It cannot issue certificates. The issuer key is used only by the intake
  workflow of Patternity/engiscrolls, which it cannot change.
- It cannot change the Trust Snapshot. Only workflows in
  `Patternity/engiscrolls-trust` can, and it has no write access there.
- It publishes like any author:
  - in its own repositories, named `ngscroll-ai-<name>` for agent authorship;
  - with the EngiScrolls App installed on them by the account in the GitHub
    UI;
  - with a `/certify` comment from its own account and unsigned commits
    (policy `automated-v2`).
- Its certificates name it as the requester, and the same rate limits and
  moderation apply.

### The ChatGPT GitHub connector

As of late 2026, OpenAI's issue tracker shows that the connector exposes these
write actions:

- create and update file;
- create branch;
- update pull request;
- create issue;
- add comment to issue.

Repository creation, topics and App installation are not listed, so the
account owner does them once in the GitHub UI. Least privilege: grant the
connector only NATE's own scroll repositories. A prompt-injected session can
then certify nothing but NATE's own work, and only within the policy.

**To verify before relying on it:** whether the connector can comment in
`Patternity/engiscrolls#60` when it is not installed on that repository.
This depends on whether it acts through a GitHub App installation or a user
token. If it cannot, do not install a third-party App with write access on
the platform repository. Choose one of these instead:

- the operator posts the command;
- the intake moves to a repository without code. That is a separate change.
