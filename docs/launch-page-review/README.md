# Launch-page references

These working desktop references cover the two P0 pages in the design brief.
The 1440 × 1000 captures use the existing visual system. Use them to review
information priority, data and states before drawing the Figma frames.

## EngiScroll detail

| Reference | What to inspect |
| --- | --- |
| [README](scroll-readme.png) | Main action, approved document navigation and publication evidence |
| [Copied](scroll-copied.png) | Clipboard confirmation without exposing the prompt |
| [Clipboard unavailable](scroll-clipboard-unavailable.png) | Feedback when the browser denies clipboard access |
| [Inventory](scroll-inventory.png) | File links, sizes, digests and archive checksums |
| [Long title](scroll-long-title.png) | ScreenGlow example with longer title and different author |

The Onboarding and ScreenGlow packages are real published data, mirrored
from GitHub Pages. README is the default document. Source and digest
links point to the exact approved revision. Optional cover, evidence and
community fields follow the selected package.

## Submit

| Reference | What to inspect |
| --- | --- |
| [Start](submit-start.png) | Source inputs and signed submission instructions |
| [Lookup in progress](submit-loading.png) | Disabled form and in-flight action |
| [Validation error](submit-error.png) | A branch name entered instead of a full commit SHA |
| [Generated manifest](submit-generated.png) | JSON, required file path and next actions |

The current source package uses `.` for the repository root. Clearing
this field exposes the two legacy paths. The generated-result example
uses the actual approved Onboarding revision and a simulated GitHub lookup
with the public owner and repository identifiers. It creates no registry PR.

## Local review

```bash
npm run build
npx tsx tests/prepare-frontend-demo.ts /tmp/engiscrolls-launch-review
python3 -m http.server 4258 --bind 127.0.0.1 --directory /tmp/engiscrolls-launch-review
```

- [EngiScroll detail](http://127.0.0.1:4258/engiscrolls/scroll/249921293/engineering-scroll-authoring/)
- [Submit](http://127.0.0.1:4258/engiscrolls/#/submit)

Specification, Community Projects and About remain P1.
