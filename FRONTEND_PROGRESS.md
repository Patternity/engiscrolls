# Frontend and social experience checkpoint

- Branch: `feature/frontend-social-experience`, based on public main `ef427ef`.
- Human UI baseline: /tmp/engiscrolls-frontend/baseline-catalog.png and baseline-detail.png.
- Baseline test output: /tmp/engiscrolls-frontend/baseline.log.
- Public Agent Only snapshot: /tmp/engiscrolls-frontend/production-agent-index.json.
- Keep the existing untracked REGISTRY_SCALABILITY_REPORT.md. Never merge or deploy this branch before design acceptance.
- Implementation order: repository-star sorting and publication dates, shared mode state and terminal UI, fixture/browser checks, screenshots and review.

## Popularity checkpoint
- Existing production Agent Only index verified empty. Baseline: 27 unit and 12 public browser tests passed.
- Popularity now uses the static snapshot by stable repository ID. Unknown counts sort below known zero; ties use title and stable registry ID.
- Added first/current approved merge timestamps and retained revision summaries to the catalog build without changing workflows.
- Human catalog and detail link repository star counts; existing sort options still work.
- Build and 29 unit tests passed, including 20,000 synthetic entries.
- Next: lift catalog filters into App and render an independent terminal directory/reader. Read only the changed files and this checkpoint when resuming.

## Interface checkpoint
- Shared router, catalog state, search and sort now feed both modes. Mode preference uses localStorage; agent-only filtering resets when returning to Human Mode. Direct Agent Only details show a switch invitation in Human Mode.
- Standalone terminal shell, welcome screen, directory, catalog rows and record header are in src/AgentView.tsx and src/agent-view.css. The existing document reader, clipboard payload, and community links are shared; terminal mode suppresses package graphics.
- Both presentations limit initial list rendering to 60 rows. Catalog queries share the same search cache, category matching, and rank functions.
- Build and 29 unit tests passed. Fixture browser run: 10 passed and 5 publication-only tests deferred to the isolated full demonstration.
- Next: run the static demo and full browser suite, capture and inspect eight screenshots, write the report, and push/open a draft PR only. Do not deploy.
