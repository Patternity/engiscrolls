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

## Root custody, online snapshots and the certification account

The production root is pinned in the reviewed, signed repository file
`scripts/trust/v3-root.json` (fingerprint, armored public key, snapshot URL,
minimum sequence). It is not taken from mutable repository settings. The
`ENGISCROLLS_V3_MINIMUM_SEQUENCE` variable can only raise the floor after cache
loss. Consumers use the same file from a reviewed checkout (`pinned` in CLI
commands).

The offline root signs a delegation (`EngiScroll Trust Delegation 1`, at most
400 days) to online snapshot keys. These keys sign the snapshot, which carries
the delegation in its envelope. A delegation must cover the snapshot's creation
time. A delegation can pin `authority`, the digest of the issuer keys and the
certification account. With that pin, an online key can only refresh time and
sequence and add revocations, which allows automated daily renewal without the
root key. Envelopes signed directly by the root remain valid.

The snapshot names the certification service account (`certifierAccountId`).
Its stars define the indexing scope. Its unedited comments in each
repository's certification Issue record issuance and select the current
certificate. Indexers and online consumers reject a validly signed but
superseded certificate. They also reject an issuance record outside seven
days of `issuedAt`, so a leaked retired key cannot place backdated
certificates in the catalog.

The `sign` command repeats preparation against GitHub and signs only a
payload it reproduces. Migration payloads are signed with `sign-migration`,
which replays the protected legacy history again. State directories and files
must belong to the current user and must not be group or world writable. A
lock left by a process that no longer exists is replaced.
