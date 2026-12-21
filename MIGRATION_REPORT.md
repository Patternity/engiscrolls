# Migration inventory and cutover

The public catalog was inspected directly. It listed five current packages and five historical revisions. The current packages are EngiScroll Onboarding 2.1.0, MicroMascot Engine Integration 0.1.0, Expressive Native UI Design 1.0.0, LineCore LED Games 1.0.0 and Hardware Driver Development for ScreenGlow 1.1.0. All five current records report maintainer self-approval. Public history contains four older Onboarding revisions and one older ScreenGlow revision. The Onboarding history endpoint exposes 1.0.0, 1.0.1, 1.0.2, 2.0.0 and 2.1.0, including the current revision.

No source repository, GitHub topic, production certificate, signing key, deployment or Onboarding version was changed. The previous audit's successful evidence reconstruction is baseline evidence, while this list is an observation of public data. A production migration requires a fresh protected comparison of moderation history and source signatures before issuing any new proof. The migration consumes the existing protected publication evidence and leaves the current legacy deployment intact.

Keep existing IDs, source SHAs, labels, dates, manifests and downloadable legacy archive bytes. Store frozen compatibility artifacts outside the new delivery path. For repositories outside the authorized scope, obtain owner installation of a certificate and the discovery topic. Rollback retains the existing Pages deployment and all prior URLs. The new index can be discarded and rebuilt without changing old publication records.

The isolated certificate test installs two separately certified source revisions into separate local directories, reopens the older revision offline, revokes its certificate, and confirms the newer cached revision remains eligible. This exercises the certificate and package data plane and does not model a moderated Issue round trip. The next cutover gate is an isolated Issue-to-certificate pilot coupled to the proposed Onboarding and browser flow.

All ten current and historical published ZIPs were retrieved from their
public URLs without GitHub authentication. Their bytes matched the SHA-256
values in the public catalog. This verifies compatibility artifacts,
separately from rechecking every moderation chain or issuing new evidence.

## Full read-only replay and isolated issuance

The protected legacy replay at `83d616dc1aa5dbe04d6cc47d32a418f75cc05caf`
completed with the real GitHub API and prepared ten evidence-bound
payloads. All ten use manifest schema 2.x, including the scroll releases
named 1.0.0, 1.0.1 and 1.0.2. The earlier preliminary report's assumption
about legacy 1.x manifests did not apply to these artifacts. All ten
retain maintainer self-approval. Their frozen archives and inventories
matched the verified source metadata and test certificates. The isolated
migration output placed five current and five history certificates in
the author repository directory layout under distinct numeric IDs.
No production key was generated or used.

The isolated root and issuer keys existed only in process memory. A clean
CLI consumer used the test trust and the migrated MicroMascot certificate
to retrieve the real pinned source without a GitHub token. The result
reported current trust and a fresh install. A second offline invocation
reopened the same verified cache and reported offline snapshot trust.
