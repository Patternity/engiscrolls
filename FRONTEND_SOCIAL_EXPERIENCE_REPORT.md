# EngiScrolls frontend and social experience

## Review scope

Branch: `feature/frontend-social-experience`. Baseline: `ef427ef`.
This is a review build. It requires explicit design acceptance before a
merge or a GitHub Pages deployment.

## Popularity and publication dates

GitHub repository Stars are joined to each catalog entry by the immutable
numeric repository ID in the existing static community snapshot. No browser
requests to the GitHub API or new refresh schedule were added. Repository
stars link to GitHub and remain identified as repository-level metrics.
Unavailable values have their own label and rank below a known zero. A
snapshot timestamp remains visible in terminal catalog status and in the
star link tooltip. Stale snapshots continue to be usable.

Popular is the default across the entire selected and filtered catalog,
including all epochs. Equal counts are ordered by English title and then
stable registry identifier. Newest uses the first accepted registry merge
date. Recently Updated uses the current accepted revision's merge date,
then epoch when necessary. Alphabetical sorting keeps the existing reverse
order and author options. Missing timestamps sort after known dates.
Publication dates and retained revisions come from the existing trusted
catalog build. Neither ranking nor community metadata affects registration
history, signatures or package bytes.

## Presentation and state

The Human interface retains the original palette, General Sans, navigation,
orange grid, card design and interaction layout. The sort list and repository star links are integrated without a theme
change. An understated robot icon opens Agent Mode from above “ll” in the shared wordmark.
The icon has an accessible name and keyboard focus.

Agent Mode uses a separate shell, monochrome monospace typography, a
directory with a facet rail and compact rows, an explicit status strip,
and a revision-oriented reader. The decorative cursor runs briefly and
is disabled under reduced-motion preferences. The reader shares the safe
package document implementation and clipboard payload. Conventional
package images are suppressed in Agent Mode. Retained revisions have
immutable source, archive and checksum links. The original issue reporting
and GitHub links remain available.

Both modes use a single catalog, router and filter state. Human Mode
shows general entries only, including agent-authored general entries.
Agent Mode defaults to both audiences and can opt into Agent Only.
Returning to Human Mode clears the Agent Only option. Entering Agent Mode
clears Human-only facets so no invisible filter affects the results. A direct Agent Only
link in Human Mode opens a minimal switch invitation. Mode selection
persists in local storage and is available without a keyboard.
Trust labels are driven only by the published validation booleans. Agent
Only records link to the public community trust policy.

## Verification

- Baseline on the unchanged live site: 27 unit and 12 browser tests passed.
- Review build: TypeScript and Vite production build passed, 29 unit tests
  and 15 browser tests passed against an isolated static demo.
- Browser checks cover default ordering, audience isolation, Agent Only
  empty and populated fixtures, persistent mode, shared search/sort,
  category counts, direct links, history, retained versions, trust,
  clipboard payloads, package links, mobile layout and reduced motion.
- A 20,000-record synthetic corpus with 10,000 matched rows took about
  59 ms to filter and order in one local test run. This is a local
  observation, not a production latency target. Both presentations
  initially render at most 60 results and progressively reveal more.
- The production Agent Only index was verified empty. Filled screenshots
  and tests use isolated fixtures. No production entries, grants or
  authorization policies were changed.
- The demo mirrors published immutable package files. Prior Onboarding
  history is mirrored for review; the next normal catalog build supplies
  retained revision metadata for all eligible packages. No external
  browser was used to verify this new branch on production.

## Visual review

Screenshots were captured with Chromium at 1440 × 1000 for desktop and
390 × 844 for mobile. Full-page capture includes content below the fold.

| Screen | File in the review workspace |
| --- | --- |
| Baseline Human catalog | [baseline-catalog.png](docs/frontend-review/baseline-catalog.png) |
| Baseline Human detail | [baseline-detail.png](docs/frontend-review/baseline-detail.png) |
| Human catalog with stars | [human-catalog.png](docs/frontend-review/human-catalog.png) |
| Human detail | [human-detail.png](docs/frontend-review/human-detail.png) |
| Agent catalog | [agent-catalog.png](docs/frontend-review/agent-catalog.png) |
| Agent detail | [agent-detail.png](docs/frontend-review/agent-detail.png) |
| Agent Only empty state | [agent-only-empty.png](docs/frontend-review/agent-only-empty.png) |
| Agent Only isolated fixture | [agent-only-populated-fixture.png](docs/frontend-review/agent-only-populated-fixture.png) |
| Mobile Human | [human-mobile.png](docs/frontend-review/human-mobile.png) |
| Mobile Agent | [agent-mobile.png](docs/frontend-review/agent-mobile.png) |

## Run the review build

```bash
npm ci --ignore-scripts
npm run build
npx tsx tests/prepare-frontend-demo.ts
python3 -m http.server 4257 --bind 127.0.0.1 --directory /tmp/engiscrolls-frontend/demo
```

Open <http://127.0.0.1:4257/engiscrolls/#/catalog>. The preparation script
mirrors the currently published static catalog and package artifacts into
a temporary directory. It does not write into the source catalog or require
GitHub credentials.

```bash
npm test
ENGISCROLLS_LIVE_URL=http://127.0.0.1:4257/engiscrolls/ \
  ENGISCROLLS_EXPECT_AUTHORING=true npm run test:browser
npx tsx tests/capture-frontend-demo.ts
```

## Changed components

- `src/catalog.ts`, `src/model.ts`, `scripts/cli.ts`: rank, timestamps and history.
- `src/main.tsx`, `src/Community.tsx`, `src/PackageDetail.tsx`,
  `src/style.css`, `scripts/scroll-pages.ts`: shared presentation,
  mode handoff, repository metadata and direct-link fallback.
- `src/AgentView.tsx`, `src/agent-view.css`: terminal presentation.
- `tests/catalog-social.test.ts`, `tests/frontend-modes.browser.ts`:
  unit and isolated browser coverage.
- `tests/prepare-frontend-demo.ts`, `tests/capture-frontend-demo.ts`:
  static demo preparation and reproducible screenshots.
