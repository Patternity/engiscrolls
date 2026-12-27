# EngiScrolls 3.1 certification policy and moderation

## Policies `automated-v1` and `automated-v2`

Both policies run the same checks. They differ only in what authorized the
source commit, and each certificate names the policy it met:

- `automated-v1`: the commit carries an OpenPGP signature of the requester,
  made with a key registered on the requester's GitHub account. The
  certificate records the signer (`signerId`). Certificates of 3.1 and 3.2 all
  use this policy.
- `automated-v2` (since 3.3): the commit has no such signature. The authorized
  request alone names the exact commit, and the certificate records no signer.

The intake applies `automated-v1` whenever the signature verifies, so signing
remains a way to record provenance. Unsigned commits, commits made through
the GitHub web editor or API and merge commits made by GitHub are all
accepted.

### Results

| Result | Meaning | Repository write | Author action |
| --- | --- | --- | --- |
| `delivered` | Certificate issued; one pull request opened | One branch, one file, one PR | Merge the PR |
| `exists` / `published` / `certified` | Same revision already has an open or merged pull request, or its certificate is already on the default branch. `certified` with `already-certified`: the commit already holds a certificate for exactly these files, for example the merge of a certificate pull request | None | None, or change the package and bump the version |
| `invalid` | A requirement failed. The reply names the code and the fix | None | Fix, push a new commit, request again |
| `unauthorized` | Requester is not the owner or a repository administrator | None | Ask an administrator |
| `denied` | Active moderation restriction | None | Appeal publicly |
| `retry` | Temporary GitHub problem or archive mismatch | None | Post the same command again |
| `app-missing` | App not installed for the repository | None | Install the App, request again |
| `throttled` | More than 5 requests per sender or 3 per repository in an hour | None | Post again after the time named in the reply |
| `cancelled` / `ignored` | Edited or deleted command, or malformed command | None | Correct and post again |
| `closed` / `conflict` | PR closed by the owner, or the branch holds other content | None | Request again |

### Blocking requirements

- The repository is public and keeps its numeric repository ID and owner ID.
- The repository is not archived or disabled.
- A is part of the history of the default branch. GitHub serves commits of
  other repositories in the fork network under any repository name; this
  check keeps them out.
- The requester is the owner or a repository administrator, checked twice:
  before signing and right before the first write. The request comment names
  the exact commit and is the authorization.
- Files that are already covered by a revoked or suspended certificate are
  not certified again from a commit that holds that certificate.
- No symlinks, submodules or special files in the package.
- The archive bytes match the tree.
- `validatePackage` passes: schemas, entrypoints, sizes, file counts and text
  safety.
- No blocking screening signal: credential access or collection, or
  validator or agent instruction override.
- No active suspension or rejection.

### Warnings (signed into the certificate, shown to users)

All other screening signals, for example external network use, shell
execution or package installation guidance. Warnings never block and never
need a maintainer.

## Moderation by exception

Moderators are listed by numeric GitHub ID in the trust repository variable
`ENGISCROLLS_MODERATORS`. Each action runs the `Moderate` workflow. It applies
the change to `v31-content.json` and publishes the next signed snapshot in
the same run.

| Action | Scope | Effect | Visible to clients |
| --- | --- | --- | --- |
| `reject` | One intake request ID, for N hours | Stops that request before or during processing; re-checked right before writing | Next fresh snapshot (stage reads it live) |
| `revoke` | One certificate ID, or repository ID + root + revision | Permanent; display and use refused | Online: after the raw CDN cache (about 5 minutes) |
| `suspend` | Repository ID, optionally root or revision; `issuance` and/or `display` | Temporary; blocks new certificates and/or hides and refuses existing ones | Same |
| `unsuspend` | A suspension ID | Lifts the suspension; never restores a revoked certificate | Same |

Examples (`gh workflow run moderate.yml -R Patternity/engiscrolls-trust -f change='...'`; before the 3.3 transfer of the trust repository, use its previous location):

```json
{"action":"reject","requestId":"2876543210","hours":24,"reason":"Spam request"}
{"action":"revoke","certificateId":"<32 hex>","reason":"Credential collection found after issuance"}
{"action":"suspend","suspension":{"id":"repo-123-2026-12","repositoryId":123,"issuance":true,"display":true,"until":"2027-01-31T00:00:00.000Z","reason":"Abuse report under review"}}
{"action":"unsuspend","id":"repo-123-2026-12","reason":"Resolved"}
```

Appeals are public. They go in the trust repository's issues and carry no
private data.
