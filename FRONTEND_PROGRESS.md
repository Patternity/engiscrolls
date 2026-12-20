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
