# Discovery

The indexing scope is the list of public repositories starred by the
Patternity certification service account. The signed trust snapshot names the
account by its stable numeric GitHub ID (`certifierAccountId`). The indexer
resolves the current login from that ID, reads
`GET /users/{login}/starred?per_page=100` with standard `Link` pagination, and
confirms the login did not change during the listing. Conditional requests
(ETags) make unchanged pages and Issue histories cheap. An unchanged
default-branch tip reuses the stored certificate envelopes instead of
re-reading Git trees.

A star only puts a repository in scope. Every certificate found in
`.engiscroll/certificates/<slug>/current.json` is verified cryptographically
against current trust. It must also be the latest issuance that the
certification account recorded in the repository's certification Issue (see
the certificate specification). Removing a star takes a repository out of the
next index after a complete listing. It is not a revocation: certificates stay
valid until signed trust revokes them.

The GitHub topic `engiscroll` remains for public discovery
(`npx tsx scripts/v3/cli.ts discover FROM THROUGH`). It is never the catalog
source. Community projects keep `engiscrolls` and `engiscroll-*`.

Failure isolation:

- A failing repository, whether unavailable or structurally invalid, adds a
  diagnostic and keeps its last verified slice.
- An incomplete starred listing keeps every previously indexed repository
  that was not seen.
- Carried records are re-verified against the current trust snapshot, so
  revocations still apply.
- A damaged local state file stops the run instead of being replaced.
- When one ID is certified in several repositories, the record with the
  latest issuance record wins and the conflict is reported.
