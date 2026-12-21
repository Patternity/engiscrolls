# EngiScrolls MicroBots

The Human Mode home page registers three decorative habitats: the blueprint rail, the trailing edge of the hero Submit button, and free space above the hero heading. The engine skips habitats without sufficient space. Route and mode changes destroy the engine and cancel visitors. The existing wordmark robot remains the Agent Mode control and shares SVG artwork with the visitors.

Run `npm ci` and `npm run dev -- --host 127.0.0.1 --port 4282`. Open `http://127.0.0.1:4282/?microbots=preview#/` to trigger each behavior or cancel it. The controls are included only in Vite development mode. Browser regressions use a local Pages-style site and cover mode and route transitions, reduced motion, narrow screens and the absence of controls in production builds.

The local dependency points to `vendor/patternity-micromascot-0.1.0.tgz`, produced by `npm pack` from MicroMascot revision `9267f75ca956ea018bcf593499a0fb322d0cbf72`. Its SHA-256 is `d5dd588bc5a20175c8bd8f18f2242aa05993a23604d28063a41563d99033c1a6`. After the approved npm release is available, compare its integrity with this archive before switching the dependency and regenerating the lockfile.

Tune the event interval, concurrency, pointer radius, character size and behavior timings in `src/microbots.config.json`. Changes take effect after rebuilding. Habitat geometry and decorative boundaries are defined in the integration code.
