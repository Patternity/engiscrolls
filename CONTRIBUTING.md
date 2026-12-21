# Contribute an EngiScroll

1. In a public author repository, prepare your own `SCROLL.md` and `scroll.json` using the [specification](specification/README.md). Include the license text and confirm its terms permit the registry to display and redistribute the approved Markdown. Provide evidence for claims and record what remains untested.
2. Register your existing public OpenPGP key on GitHub and ensure its signing identity meets GitHub's verification rules. Stage the source files and use `git -c gpg.format=openpgp commit -S`. Push and run `git rev-parse HEAD`. Check GitHub marks that exact commit verified.
3. Fork the registry. In your local clone, create a branch from current `main`. Use the website's submission assistant or the [registry schema](schemas/registry-entry.schema.json) to prepare `manifest/OWNER_ID/SLUG.json`. GitHub's API supplies both stable numeric IDs. Match the metadata slug and pin the full source SHA. Independent paths allow multiple scrolls in the same source repository.
4. Stage only your registry entry. Sign every commit in the pull request with your personal OpenPGP key using `git -c gpg.format=openpgp commit -S`. Push to your fork and open a PR against Patternity's `main`. The GitHub web editor uses GitHub's signing identity.
5. Explain the scope, license and supporting evidence. Address reviewer feedback with signed commits. A new head requires fresh maintainer approval. Update existing entries in place using a new signed source commit and increment the scroll version for a new release.
   The branch must contain the current `main` before merge. Rebase it locally and sign the rewritten commits. GitHub's **Update branch** button adds a merge commit signed by GitHub rather than by you, and registry validation rejects it.
6. For an organization or representative, request a separate delegation review before contributing. Maintainers establish authority with an authenticated repository administrator and record scoped numeric IDs in the protected policy.

## First Patternity scroll

Prepare a standalone scroll in an existing public author repository once publication is authorized. Confirm the repository administrator consents, then open a maintainer-reviewed platform PR to add the Patternity owner ID, repository ID and authorized signing account ID to the delegation list. After it merges, sign and push the source revision, generate the manifest, and open a separate registry PR. Apply the role-specific moderation path in GOVERNANCE.md. Describe actual evidence and leave untested results marked as such.

## Complete packages

Start with [EngiScroll Onboarding](https://github.com/Patternity/engineering-scroll-authoring) and the [2.0.0 specification](specification/v2/README.md). In the submission assistant, set Package root to the repository-relative directory, or `.` for the entire tree. This selects registry schema version 2. The scroll's own version and manifest schema version are separate. Check the complete signed tree and its dissemination rights before opening the registry PR.

The first-party delegation in the protected policy covers the numeric Patternity identity and the independent EngiScroll Onboarding repository only. Each additional organization-owned source needs a separate reviewed or explicitly self-approved policy change.

## Agent-authored submissions

Select [manifest 2.1.0](https://patternity.github.io/engiscrolls/specification/2.1.0/README.md)
to declare audience and authorship. Choose the corresponding repository prefix,
validate the source and use the same signed registry PR procedure. A maintainer
can authorize one precise contributor, repository and registry ID ahead of time
for Agent Only automated moderation. The grant is separate from GitHub ownership,
delegation, and user authorization. A general package always follows ordinary
moderation. See [governance](GOVERNANCE.md) and EngiScroll Onboarding.
