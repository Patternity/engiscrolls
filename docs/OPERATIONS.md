# Registry operations

## Validation and merge

The registry schema stores one immutable revision per `manifest/OWNER_ID/SLUG.json`. Repository and owner IDs are checked against GitHub. Login and canonical repository URL must match the current identities. A source rename can be reflected in the next normal signed update. A transfer requires a reviewed removal and fresh submission.

The trusted workflow runs from the base branch on `pull_request_target`. It reads Git objects at the event SHA, compares against the merge base with rename inference disabled and rejects deletes by ordinary authors, non-regular file modes, unexpected paths, mixed infrastructure and registry changes, and identity mismatches. GitHub's authenticated PR author ID is authoritative. The recorded status is bound to the exact head. Reviewers must follow the status URL and verify it points to the canonical **Trusted registry review** workflow with a successful validation step for the current PR head. Status names and an expected app alone do not prove which workflow posted a result.

For each commit, GitHub must report cryptographic verification with reason `valid`. The validator then requires OpenPGP armor and verifies the exact GitHub verification payload using the current public GPG keys associated with the authorized numeric account ID. The signed tree must match GitHub's commit tree. The check fails if keys are removed or revoked. Registry contributors sign every introduced commit with their own registered key. Personal source repositories accept the authorized owner and scoped delegates. Organization sources require a reviewed repository-specific delegation. Validate locally with `ENGISCROLLS_PUBLISH=true npm run catalog` and an authenticated GitHub token when a trusted publication reconstruction is needed.

Use GitHub's **Create a merge commit** option. GitHub's web-flow OpenPGP keys have separately pinned fingerprints and the publish job requires the merge commit to match a merged PR with applicable moderation evidence on the exact head. The merge preserves the author's signed commits. Squash and rebase are disabled. The platform bootstrap has a pinned starting commit and a pinned maintainer signing identity for initial direct infrastructure commits. Direct manifest changes fail publication.

## Deployment

The Pages workflow reconstructs trusted evidence from main's first-parent history. It confirms each changed manifest file matches the reviewed head, verifies approved source revisions and source blob hashes, generates the catalog in stable ID order, builds at a relative base and deploys a Pages artifact. Loose publication metadata is avoided so an unchanged approved registry rebuilds deterministically. Unavailable keys, incomplete API responses, excessive scope or an inaccessible source cause the build to fail closed. There is no mutable fallback. GitHub Pages retains the previous successful release after a failed build.

A reviewed removal resolves a failure in a currently listed source. It does not resolve a failure in replayed history: every build re-verifies the commits of each merged pull request since the pinned bootstrap against the contributor's current GitHub keys. If a past contributor removes their signing keys or account, publication stays blocked until a reviewed infrastructure change addresses that history.

The build reads the GitHub API sequentially. Each merged pull request costs about nine requests plus one per pull request commit. Each current or retained package revision costs one request per Git tree and one per file. Verified Git objects and the canonical workflow lookup are read once per build. The cost grows with registry history and needs to stay well inside the `GITHUB_TOKEN` rate limit and the job timeout.

For a new deployment, set **Settings → Pages → Source** to GitHub Actions, configure the `github-pages` environment for `main`, and run the canonical Pages workflow. The deploy job alone receives Pages write and OIDC permissions.

## Review and evidence

Automated signals cover credential collection, downloads and execution, persistence, destructive operations, obfuscation, security controls, network destinations and instruction overrides. They indicate where people should inspect context, scope and reproducibility. Review supporting files and external destinations directly at pinned revisions. A signal is neither an approval nor a finding of malicious intent.

The optional AI adapter accepts scroll text and structured metadata as data and emits a constrained findings report. A future adapter must supply reviewed instructions independently, disable tool access, avoid secrets and external operations, and keep the result advisory. The default has no provider and records `not performed`. For manual review, record the criteria and conclusions in the PR. Experimental and community evidence only belongs in an author claim when linked to reproducible evidence. The MVP displays no independent experimental, community or AI endorsement.

## Future scope

A commercial marketplace could be evaluated independently of this registry. Payments, subscriptions, accounts, private distribution and automated scroll execution are outside the current design.

GitHub blocks this workflow's event by default on public repositories. In the EngiScrolls repository, **Settings → Actions → Policies** must permit `pull_request_target` specifically for `.github/workflows/validate.yml`. Keep the workflow path scoped and verify a run on a test PR after policy changes.

## Package releases and single-maintainer moderation

See [Governance](../GOVERNANCE.md) for the exact-head moderation comment and the separation between the review-only ruleset and non-bypassable branch protection. The public catalog classifies each approval. Use the existing commit-signature and Pages protections in both paths.

The ZIP and SHA-256 are produced from the validated byte inventory, using a fixed archive timestamp and stable file order. The archive, checksum and inventory are placed under a Git-revision-and-digest URL. Build output is derived and is not committed. The static release carries the currently approved revision of each package. Save its ZIP and the inventory if an operator needs retention after a subsequent revision supersedes it.

GitHub may omit the Actions run's pull request association after merge or for fork events. Current trusted jobs include the numeric pull request in the job name after binding the exact event head. The bootstrap PR used the previous workflow, so its observed PR, head and Actions run identifiers are pinned together and all other run, signature and approval checks still apply.

The GitHub web-flow OpenPGP public keys are stored in scripts/trust and pinned by fingerprint in the validator. Their source is https://github.com/web-flow.gpg. Review any key rotation in a separate signed infrastructure PR. User public keys are still resolved by GitHub account ID. Remote API reads use bounded retries and fail closed. Source reads for both registry schema versions recompute every Git tree and blob identifier from the API response.

Each approved package also has a shareable HTML page at `scroll/OWNER_ID/SLUG/`. The page works with JavaScript disabled and links to the existing catalog, checksum, inventory and immutable ZIP. The page identifies the approved Git revision and the skill path inside the archive. One link selects the current approved revision. The linked ZIP and inventory are specific to that revision.
