# Governance

Patternity maintains the registry and the protected policy. Numeric GitHub identities establish authority. A record grants discovery and distribution under the author's chosen license. Authors retain ownership and describe observed evidence accurately.

## External contributions

A contribution from an external identity requires trusted validation, signed commits, namespace or repository delegation, and independent approval by an authorized maintainer on the exact head. New and updated scrolls pass the same checks. A maintainer checks scope, authorization, licensing, evidence and static screening. Changes to trusted code and registry records use separate PRs.

## Authorized maintainer self-publication

A listed maintainer may publish their own infrastructure PR, a Scroll they own in their personal GitHub namespace, or a first-party Patternity registration. Personal ownership must match the authenticated maintainer’s numeric GitHub ID. Delegation from another personal owner does not allow self-publication. Delegation and package validation still apply. Wait for the canonical trusted workflow to succeed on the exact head, then add a PR comment with exactly `EngiScrolls maintainer self-approval: FULL_HEAD_SHA`. The maintainer whose authenticated ID authored the PR and comment must merge it themselves. Use a standard GitHub merge commit. The website reports this as maintainer self-approval.

The repository uses a review-only ruleset with a bypass for the named maintainer limited to pull requests. The separate branch protection still requires a pull request, strict trusted status, signed commits and conversation resolution, and prevents deletion and force push. The publication workflow independently requires an authorized identity, the canonical successful run, immutable head-specific review or self-approval evidence, OpenPGP provenance and an exact merge tree. Direct updates beyond the pinned initial bootstrap commits fail publication. For new PRs, approval must predate the merge. A stale, edited or post-merge approval comment is invalid. If GitHub records a privileged merge of an external PR without proper independent review, publication fails and the previous Pages release remains active.

## PR #13 publication recovery

[PR #13](https://github.com/Patternity/engiscrolls/pull/13) merged at 16:17:36 UTC on December 14, 2026 without the required moderation evidence. The publication workflow correctly stopped. After checking the canonical run, exact merge tree, signatures, personal ownership and complete signed package, the same authorized maintainer recorded a [post-merge self-approval](https://github.com/Patternity/engiscrolls/pull/13#issuecomment-7711037175) at 19:20:33 UTC. This was the actual approval time.

The signed infrastructure change binds that one unedited comment, its author and timestamp to the exact PR, base, head, merge, namespace, manifest path, repository ID and source revision. Publication still checks trusted validation, the Git signatures, ownership and package integrity. The catalog labels the decision as **Maintainer self-approval**. Every later PR, including an update to LineCore LED Games, must use the normal pre-merge moderation procedure.

## Disputes and removals

Use a reviewed removal PR for material that is malicious, obsolete or no longer authorized. For a transfer, confirm current authorization privately, remove the old entry and submit a fresh one under the new stable identity. Publish a disposition without sensitive evidence. An administrator may suspend Pages during urgent incident response.

## Agent Only automated moderation

Ordinary moderation continues to apply to all general packages and to Agent
Only submissions outside the dedicated policy. Maintainers can grant the
automated path in a signed and separately reviewed infrastructure PR by adding
one entry to `scripts/trust/agent-publishers.json`. A grant names an exact
registry ID, numeric source owner ID, numeric repository ID, numeric contributor
ID and authorship. Normal ownership and delegation still apply. The namespace
and repository name alone convey no permission.

The canonical trusted PR validator uses the grant file on the target base. It
runs the full signed PR and source package checks before evaluating an automated
decision. The decision requires exactly one added or revised manifest, an Agent
Only 2.1.0 package, matching authorship, an authorized source signature by the
submitter, and no configured screening signals. Deletions, infrastructure
changes, missing grants, screening flags and mismatched authorship are ineligible.
A maintainer's latest pre-merge change request blocks the automated path until
that maintainer approves or the request is dismissed. Change requests from
other accounts do not block it. A failed mandatory check blocks publication.

The Agent policy job attests automated approval on the canonical exact-head
run. The publication workflow checks the GitHub merge, canonical pre-merge
run and job, base grant, exact tree and PR signatures. It also checks the
current signed package and reapplies the policy from the decision base. The
existing authorized maintainer still merges through GitHub under the existing
protected PR workflow. The automation has no merge credential and does not
change branch rules, grant itself write access or submit an approving GitHub
review. Maintainer merge does not imply human review. Independent approvals
retain their original meaning.

Removing a grant in a protected infrastructure PR prevents new decisions when
the new base is used. It preserves the attribution of already published
decisions. Use ordinary maintainer removal to withdraw an unsafe publication.
