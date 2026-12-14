# Registry operations

## Validation and merge

The registry schema stores one immutable revision per `manifest/OWNER_ID/SLUG.json`. Repository and owner IDs are checked against GitHub. Login and canonical repository URL must match the current identities. A source rename can be reflected in the next normal signed update. A transfer requires a reviewed removal and fresh submission.

The trusted workflow runs from the base branch on `pull_request_target`. It reads Git objects at the event SHA, compares against the merge base with rename inference disabled and rejects deletes by ordinary authors, non-regular file modes, unexpected paths, mixed infrastructure and registry changes, and identity mismatches. GitHub's authenticated PR author ID is authoritative. The recorded status is bound to the exact head. Reviewers must follow the status URL and verify it points to the canonical **Trusted registry review** workflow with a successful validation step for the current PR head. Status names and an expected app alone do not prove which workflow posted a result.

For each commit, GitHub must report cryptographic verification with reason `valid`. The validator then requires OpenPGP armor and verifies the exact GitHub verification payload using the current public GPG keys associated with the authorized numeric account ID. The signed tree must match GitHub's commit tree. The check fails if keys are removed or revoked. Registry contributors sign every introduced commit with their own registered key. Personal source repositories accept the authorized owner and scoped delegates. Organization sources require a reviewed repository-specific delegation. Validate locally with `ENGISCROLLS_PUBLISH=true npm run catalog` and an authenticated GitHub token when a trusted publication reconstruction is needed.

Use GitHub's **Create a merge commit** option. GitHub's web-flow OpenPGP keys have separately pinned fingerprints and the publish job requires the merge commit to match a merged PR with an approval on the exact head. The merge preserves the author's signed commits. Squash and rebase are disabled. The platform bootstrap has a pinned starting commit and a pinned maintainer signing identity for initial direct infrastructure commits. Direct manifest changes fail publication.

## Deployment

The Pages workflow reconstructs trusted evidence from main's first-parent history. It confirms each changed manifest file matches the reviewed head, verifies approved source revisions and source blob hashes, generates the catalog in stable ID order, builds at a relative base and deploys a Pages artifact. Loose publication metadata is avoided so an unchanged approved registry rebuilds deterministically. Historically unavailable keys, incomplete API responses, excessive scope or an inaccessible source cause the build to fail closed. There is no mutable fallback. Resolve the cause or submit a reviewed removal. GitHub Pages retains the previous successful release after a failed build.

For a new deployment, set **Settings → Pages → Source** to GitHub Actions, configure the `github-pages` environment for `main`, and run the canonical Pages workflow. The deploy job alone receives Pages write and OIDC permissions.

## Review and evidence

Automated signals cover credential collection, downloads and execution, persistence, destructive operations, obfuscation, security controls, network destinations and instruction overrides. They indicate where people should inspect context, scope and reproducibility. Review supporting files and external destinations directly at pinned revisions. A signal is neither an approval nor a finding of malicious intent.

The optional AI adapter accepts scroll text and structured metadata as data and emits a constrained findings report. A future adapter must supply reviewed instructions independently, disable tool access, avoid secrets and external operations, and keep the result advisory. The default has no provider and records `not performed`. For manual review, record the criteria and conclusions in the PR. Experimental and community evidence only belongs in an author claim when linked to reproducible evidence. The MVP displays no independent experimental, community or AI endorsement.

## Future scope

A commercial marketplace could be evaluated independently of this registry. Payments, subscriptions, accounts, private distribution and automated scroll execution are outside the current design.

The public catalog uses hash routes so individual links can be refreshed on Pages.
