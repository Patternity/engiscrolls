# EngiScrolls issuance log and catalog index

This repository holds the public issuance log of
[EngiScrolls](https://engiscrolls.dev) and publishes the catalog index at
`https://api.engiscrolls.dev/v1/catalog.json`.

- **`log/YYYY-MM.jsonl`.** One line per issued certificate, appended by the
  EngiScrolls certification App before the certificate reaches the author's
  repository. Lines are never edited or removed. Each line holds identifiers
  only; the schema is
  [issuance-log 1](https://engiscrolls.dev/schemas/issuance-log/1/schema.json).
  Lines marked `"backfill": true` record certificates issued before the log
  existed.
- **Catalog index.** The `Reconcile catalog index` workflow reads the log,
  checks each repository on GitHub and verifies changed certificates. It
  publishes the packages that are on their default branch, carry the
  `engiscroll` topic and hold a valid, unrestricted certificate. The schema is
  [catalog 1](https://engiscrolls.dev/schemas/catalog/1/schema.json).

The index is a cache for discovery, not a source of trust. The site and the
agent client verify every certificate against the signed trust snapshot
before they use it.

Design: [EngiScrolls 3.2 architecture](https://github.com/Patternity/engiscrolls/blob/main/docs/v32/ARCHITECTURE.md).
