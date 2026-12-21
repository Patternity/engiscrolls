# EngiScroll Certificate 1

The payload schema is `schemas/certificate/1/schema.json`. Its version is independent of the manifest. Current prototype support covers manifests 2.0.0 and 2.1.0. A source signature attests authorship. A detached OpenPGP certificate attests approval of precisely the source commit, package root and SHA-256 inventory.

The envelope is UTF-8 compact JSON with keys `message` and `signature`, in that order, and one LF. `message` is canonical padded Base64. Decode it to binary bytes. These bytes are the ASCII line `EngiScroll Certificate 1` plus LF, compact UTF-8 JSON of the flat payload with keys sorted lexically, and one LF. Integers must be exact safe integers. Strings use ECMAScript JSON escaping. Canonical verification reconstructs and byte-compares the entire envelope, rejecting duplicate properties, alternate encodings, unknown fields and extra whitespace. OpenPGP verifies the binary bytes with exactly one detached armored signature. Key and digest algorithms are handled by the established OpenPGP library.

The GitHub repository and owner IDs identify the source regardless of rename. A fork, transfer or recreation cannot inherit a certificate. `issuedAt` and optional original publication timestamp use UTC ISO with milliseconds. A decision link identifies the recorded review. Signature verification and checking the underlying moderation decision are separate issuer duties.

The inventory preimage is the existing validator's deterministic ordered file list, serialized as compact JSON plus LF. The verifier regenerates it from approved Git blobs and verifies each Git object's integrity through existing readers. GitHub-generated ZIP bytes are irrelevant.

Canonical discovery is the default branch tip resolved to a commit, then `.engiscroll/certificates/<slug>/current.json`. Save the same envelope as `<revision>.json` in that directory for history. Only `current.json` is read by default. Keep certificates outside the certified source tree at the approved revision. The source commit precedes the certificate commit, including when the package root is `.`. A copied Issue comment or envelope retains its signature after deletion but no longer supplies an online discovery path.

Repository-native package roots may remain `.` after the first
certification. The native tree reader reserves the repository-root
`.engiscroll` Git directory as distribution metadata and excludes it from
source inventories. Its Git object must be a directory. The old registry
validator retains its original package-root rules.

Each source repository has one canonical certification Issue in
Patternity/engiscrolls: the only Issue titled
`EngiScrolls certification: <repositoryId>` that the certification account
opened.
Maintainer decisions and Agent Only requests are comments in that Issue. The
optional `certificationIssue` field names it; otherwise the Issue in the
decision link is used. After the author places a certificate, the
certification account comments
`EngiScrolls v3 issued: <certificateId> <repositoryId> <revision> <packageRoot> <level>`
in that Issue and stars the repository. For each repository and package root,
the latest such unedited comment defines the current certificate. This gives
issuance history and protects against rollback without a separate journal.
The indexer also keeps a local floor per EngiScroll ID.

The issuance comment embeds the signed envelope in a `json` code block. The
index takes the current certificate from the canonical Issue, so placing it in
the author repository is optional. The release publishes each indexed envelope
at `scroll/<id>/certificate.json` for agents, which verify it themselves.
