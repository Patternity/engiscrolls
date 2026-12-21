# Repository-native certification

Status: experimental branch, no production switch. GitHub stores source and prospective certificate files. EngiScrolls defines package and certificate contracts, verifies authority and derives an index. The index never authorizes execution or certifies a package.

Baseline: main `83d616d`. The uncommitted Claude audit was inspected and its functional fixes were imported in signed baseline commit `6a73368`. The original audit workspace was preserved. No other agent in the current task tree was editing the repository. The audit report remains with the original checkout.

## Current implementation

The release candidate runs with `npx tsx scripts/v3/cli.ts`. Issue-bound
manual or automatic preparation, signing, author-side placement, signed
trust updates, bounded Git-tree delivery, verified cache reuse and
incremental lightweight indexing are available. The catalog is opt-in
until cutover, with legacy URLs and packages preserved. The indexing scope
comes from the certification account's stars. Issuance history and the
current revision come from per-repository certification Issues. The topic
`engiscroll` is for public discovery only. One repository's failure never
stops the catalog. The isolated
preview builds without Pages write permissions.

## Legacy dependency map

| Consumer | Current behavior | Cutover condition |
| --- | --- | --- |
| `scripts/cli.ts`, `scripts/publication.ts`, Pages | Replay protected merges; verify historical author/merge signatures; build central archives | Preserve verified migration evidence and compare shadow index plus every historical revision |
| Catalog and detail UI, Copy for Agent, Submit | Registry and Page ZIP links, embedded package details, manifest contribution | Lazy certified detail resolution and an Issue-based submission UI |
| Agent CLI, local cache, Onboarding | Pinned trusted Pages resolutions and historical archive metadata | Verify author repository certificates with authenticated fresh trust; keep existing cache keys and permissions |
| Agent Only | Separate index, delegated policy and explicit level | Adopt scoped issuer authority, maintain the existing Agent Only policy and preserve historical visibility |
| Community and profiles | Numeric owner/repo IDs, topic attribution and GitHub Stars | Join on stable IDs; retain existing community topics and author URLs |

Trust anchors, freshness metadata, revocations and issue decision authority remain central. An author's ordinary repository write access cannot certify revisions. No production trust anchor or key was enabled. Existing URL routing, archives, moderation, Onboarding and Pages remain active. The shadow command is explicit. No network backend or runtime dependencies were added.
