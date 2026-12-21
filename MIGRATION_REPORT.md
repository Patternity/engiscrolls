# Migration inventory and cutover

The public catalog was inspected directly. It listed five current packages and five historical revisions. The current packages are EngiScroll Onboarding 2.1.0, MicroMascot Engine Integration 0.1.0, Expressive Native UI Design 1.0.0, LineCore LED Games 1.0.0 and Hardware Driver Development for ScreenGlow 1.1.0. All five current records report maintainer self-approval. Public history contains four older Onboarding revisions and one older ScreenGlow revision. The Onboarding history endpoint exposes 1.0.0, 1.0.1, 1.0.2, 2.0.0 and 2.1.0, including the current revision.

No source repository, GitHub topic, production certificate, signing key, deployment or Onboarding version was changed. The previous audit's successful evidence reconstruction is baseline evidence, while this list is an observation of public data. A production migration requires a fresh protected comparison of moderation history and source signatures before issuing any new proof. Historical 1.x records require a compatibility mapping before their migration certificates can be issued.

Keep existing IDs, source SHAs, labels, dates, manifests and downloadable legacy archive bytes. Store frozen compatibility artifacts outside the new delivery path. For repositories outside the authorized scope, obtain owner installation of a certificate and the discovery topic. Rollback retains the existing Pages deployment and all prior URLs. The new index can be discarded and rebuilt without changing old publication records.

The isolated certificate test installs two separately certified source revisions into separate local directories, reopens the older revision offline, revokes its certificate, and confirms the newer cached revision remains eligible. This exercises the certificate and package data plane and does not model a moderated Issue round trip. The next cutover gate is an isolated Issue-to-certificate pilot coupled to the proposed Onboarding and browser flow.

All ten current and historical published ZIPs were retrieved from their
public URLs without GitHub authentication. Their bytes matched the SHA-256
values in the public catalog. This verifies compatibility artifacts,
separately from rechecking every moderation chain or issuing new evidence.
