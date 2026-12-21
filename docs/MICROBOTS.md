# EngiScrolls MicroBots

The Human Mode home page registers three decorative habitats: the blueprint rail, the trailing edge of the hero Submit button, and free space above the hero heading. The engine skips habitats without sufficient space. Route and mode changes destroy the engine and cancel visitors. The existing wordmark robot remains the Agent Mode control and shares SVG artwork with the visitors.

Run `npm ci` and `npm run dev -- --host 127.0.0.1 --port 4282`. Open `http://127.0.0.1:4282/?microbots=preview#/` to trigger each behavior or cancel it. The controls are included only in Vite development mode. Browser regressions use a local Pages-style site and cover mode and route transitions, reduced motion, narrow screens and the absence of controls in production builds.

EngiScrolls installs the exact public npm release `@patternity/micromascot@0.1.0`. The registry tarball matches the archive built from MicroMascot revision `9267f75ca956ea018bcf593499a0fb322d0cbf72`. Its SHA-256 is `d5dd588bc5a20175c8bd8f18f2242aa05993a23604d28063a41563d99033c1a6`.

Tune the event interval, concurrency, pointer radius, character size and behavior timings in `src/microbots.config.json`. Changes take effect after rebuilding. Habitat geometry and decorative boundaries are defined in the integration code.

The compact Human Mode catalog registers a path only in the free space
between navigation and the Submit button, plus a peekaboo habitat beside
Submit. Geometry is resolved at event time and the engine skips paths
that cannot fit. Both running directions and peekaboo are eligible for
the engine's randomized selection. Full Hero, mobile, route and mode
changes deactivate these visitors. Individual pages explicitly register
habitats and compatible behavior IDs. The engine chooses among eligible
registrations without discovering arbitrary DOM elements.
