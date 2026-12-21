# Trust, revocation and custody

The verifier authenticates an OpenPGP-signed snapshot with sequence, creation and expiration against an independently provisioned trust root. The snapshot pins issuer keys, permitted levels and optional issuer scope for Agent Only. The client stores the authenticated snapshot and rejects sequences below its recorded floor or its provisioned minimum.

Expired online trust fails closed. Offline mode labels its result as trust as of the provided snapshot. A historical signature can remain mathematically correct after its authorization ends. Known revoked certificate IDs, repository/revision pairs and keys are denied. A forged higher level is rejected even when signed by a trusted key that lacks that authority.

Rotate by introducing the new public key through protected review and assigning explicit issuance intervals and levels. Preserve old public keys for the historical period they signed. For compromise, revoke the issuer and publish an updated checkpoint through the authenticated channel. Offline clients cannot learn new revocations until refreshed.

Production activation requires approval of the trust root and independent audit of the authenticated update mechanism. Choose and provision an issuer key under owner-controlled custody. The prototype's signing routine uses a named existing OpenPGP key through local GnuPG. Keep secret material outside repositories and workflow runners. Issue automation must establish exact decision, scope, source signer, screening and evidence before any signer invocation. Until this gate is implemented, use the commands only in an isolated environment.

The manual preparation command confirms an unedited comment by an existing
maintainer on a Patternity EngiScrolls Issue. Its text must be exactly
`EngiScrolls v3 decision: REPO_ID OWNER_ID AUTHOR_SIGNER_ID REVISION PACKAGE_ROOT LEVEL`.
The reviewer must be independent for `human-reviewed`. Self-approval is
limited to the author's own namespace and first-party Patternity sources
under the existing repository authorization rules. A protected issuer's
signing session must still review evidence and screening results; the
manual CLI is not an unattended signing service.

The RC authenticates trust checkpoint updates with a detached OpenPGP
signature verified against a separately provisioned root fingerprint.
It stores the last authenticated envelope atomically and refuses lower
sequence numbers or different bytes at the same sequence. Known
revocation tombstones cannot disappear. Agent Only publication uses
a separately signed portable delegation bound to the exact source
namespace, repository, submitting signer, authorship and validity
interval. A snapshot can revoke individual grant IDs. Authorized
automated issuers cannot label their work independently reviewed unless
the provisioned trust explicitly gives them that separate authority.
