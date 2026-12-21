# Independent audit handoff

Inspect branch `architecture-v3`, starting from the signed audit baseline. The original workspace and its report were preserved. The prototype adds contracts and read-only or local commands. Production continues on main.

Reproduce with `npm ci --ignore-scripts`, `npm test`, `npx tsc --noEmit` and `npx tsx scripts/v3/benchmark.ts`. The catalog browser suite can be served via the existing Pages fixture tool and normal Playwright command. Check canonical byte validation, ownership after transfer, issuer eligibility, signature revocation behavior, verified local reuse and rejection of altered installed bytes.

Priority review items include trusted snapshot transport and rollback persistence, issuer-key separation, normalized GitHub API errors, over-budget discovery, TOCTOU around source identity, shadow-index persistence, an independent certified-version Copy for Agent journey, legacy evidence mapping, and test issue-to-certificate issuance. Prepare protected release gates before requesting owner approval. Do not initialize a production trust root or switch Pages during review.

Administrative steps after the audit: approve how the v3 trust root and issuance key are provisioned; approve issuer and Agent Only scopes; approve the certification decision and revocation update process; authorize certificate and topic placement in each existing author repository or arrange owner installation; compare the shadow index with the full verified legacy inventory; and explicitly approve production activation. No v3 remote branch was pushed.
