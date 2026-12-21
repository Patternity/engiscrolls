# EngiScrolls 3.0 audit handoff

The candidate is local on separately signed branches named `architecture-v3`
in EngiScrolls and EngineeringScrollAuthoring. The protected production
publisher and its public site remain active. The original Claude audit
worktree was preserved. Commit `6a73368` carries its fixes in the platform
branch.

## Review and reproduction

- Run `npm ci --ignore-scripts && npm test && npx tsc --noEmit`.
- Use [the release runbook](docs/CERTIFICATION_RELEASE_RUNBOOK.md) to build the
  isolated Pages-style site and run the legacy and certification browser
  suites separately. The preview fixture is not a public certified source.
- Run `npx tsx scripts/v3/benchmark-chain.ts`. Benchmark timings are
  approximate and host-specific. It signs and verifies unique certificates,
  but substitutes GitHub Search and omits actual transport costs.
- `tests/architecture-v3-pilot.test.ts` covers an exact manual Issue decision,
  author and issuer signatures, local certificate placement in real Git
  history, repository discovery, indexing, agent text and clean cache reuse.
  The isolated adapter supplies GitHub API responses. The Agent Only
  path verifies a portable grant, exact signer and clean source, denies
  elevation by an automated signing key, and rejects revoked grants.
- The legacy migration replay used the live GitHub API for all protected
  main history through `83d616d`. All 10 source revisions verified.
  `scripts/v3/migration-pilot.ts` signed and checked all ten test
  certificates and verified and preserved all five historical archives.
  A separate tokenless CLI invoked the real GitHub source for MicroMascot
  from an empty local cache and reused the verified cache offline.
- The browser suite verifies actual clipboard data in the isolated
  certification preview. It also checks the prior Copy for Agent and
  design, attribution, community and browser navigation compatibility.
  A second independent AI session and a real GitHub certification Issue
  round trip have not been performed. The pilot did not create an Issue,
  publish test certificates or modify any public source repository.
- The updated Onboarding module was validated from its own worktree.
  This draft is not the currently approved production Onboarding.

## Security points for independent review

1. Confirm trust root provisioning and emergency root rotation through an
   independently authenticated operator channel. Issuer and delegation key
   rotations use signed snapshots. Root key replacement is intentionally an
   administrative re-provisioning step.
2. Check state-directory ownership and access on the actual operator host.
   Sequence rollback persists across runs, but a privileged local actor
   can remove cached state. Protected Pages variables must carry the
   minimum checkpoint floor across cache loss.
3. Exercise key role separation in a production-like signer environment.
   The compiler and indexer only handle public keys. CLI `sign` is a
   privileged local command. Do not pipe arbitrary contributor payloads
   into it. Pilot preparation reads Issue data and Git objects as inert
   data. No trusted workflow executes author code.
4. Review revoked or unavailable repositories and search lag. Topic
   membership is discovery only. A partial scan does not replace a
   complete deployment. A previously deployed signed snapshot is only
   usable inside its validity window.
5. The certified browser catalog trusts the Pages build for display.
   The agent independently verifies the repository ID, OpenPGP certificate,
   current trust and complete inventory. Do not use cards as trust proofs.
6. GitHub Search at scale remains subject to rate limit and same-second
   saturation. Shards reduce individual asset size. Complete browser
   search currently downloads every shard. Host and browser benchmarks
   do not establish service capacity.
7. Verify first cutover and rollback against the protected repository,
   the actual checked-in Pages environment, and maintained recovery
   artifacts. No workflow was dispatched to production from this branch.

## Administrative acceptance

The runbook specifies key provisioning, checkpoint publication, live
migration issuance and source-owner placement, explicit Pages activation,
and rollback without rewriting or discarding old data. No v3 remote branch,
production key, GitHub Issue, author topic or deployment was created here.
