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

## Review checkpoint
- Implementation and visual review complete. All 29 unit tests and all 15 Chromium tests passed against the isolated static review build.
- The direct Agent Only test uses the canonical generated static URL. It verifies the initial Human invitation, then switches on the same page and verifies publication evidence, archive and clipboard actions.
- Ten screenshots, including two live baseline captures, are retained in docs/frontend-review. The populated Agent Only screenshot uses an isolated fixture.
- Local demo: http://127.0.0.1:4257/engiscrolls/#/catalog. If the temporary server or files are gone, run the three preparation and server commands in FRONTEND_SOCIAL_EXPERIENCE_REPORT.md.
- Exact continuation: review the draft PR and screenshots. Make any requested design adjustments on the same branch, rerun the documented tests, and wait for explicit design acceptance before merging or deploying. No production changes were made by this branch.

## Robot entry refinement
- Human Mode now uses a small robot icon without a visible label for Agent Mode. The accessible name, keyboard focus, and terminal exit control are retained.
- Refreshed the Human review screenshots. Build, 29 unit tests, and all 15 local demo browser tests passed.
- Continue design review in draft PR #37. No production deployment until acceptance.

## Wordmark refinement
- Moved the robot over “ng” in the wordmark. The home link and mode control are separate keyboard targets.
- Verified glyph alignment and full mobile visibility. All 15 demo browser tests passed, and the Human screenshots are updated.

## Robot placement refinement
- Centered the robot above “ll”, with two feet placed close to the wordmark. Rechecked alignment, mobile visibility, keyboard access, and all 15 demo browser tests.
