# Trust, revocation and custody

The verifier takes an explicitly trusted snapshot with sequence, creation and expiration, pinned issuer key fingerprints, allowed levels and repository scope for Agent Only. An operator must authenticate this file before passing it. Reject rollback below the remembered sequence floor. The prototype exposes the floor to its caller. Persisting and authenticating the latest checkpoint across CLI runs remains a release requirement.

Expired online trust fails closed. Offline mode labels its result as trust as of the provided snapshot. A historical signature can remain mathematically correct after its authorization ends. Known revoked certificate IDs, repository/revision pairs and keys are denied. A forged higher level is rejected even when signed by a trusted key that lacks that authority.

Rotate by introducing the new public key through protected review and assigning explicit issuance intervals and levels. Preserve old public keys for the historical period they signed. For compromise, revoke the issuer and publish an updated checkpoint through the authenticated channel. Offline clients cannot learn new revocations until refreshed.

Production requires an approved trust root and an independently audited authenticated update mechanism. Choose and provision an issuer key under owner-controlled custody. The prototype's signing routine uses a named existing OpenPGP key through local GnuPG. Keep secret material outside repositories and workflow runners. Issue automation must establish exact decision, scope, source signer, screening and evidence before any signer invocation. Until this gate is implemented, use the commands only in an isolated environment.
