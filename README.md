# EngiScrolls

A curated registry of reusable engineering knowledge for AI agents. A project of [Patternity](https://github.com/Patternity).

[Public catalog](https://patternity.github.io/engiscrolls/) · [EngiScroll Specification](specification/README.md) · [Contributing](CONTRIBUTING.md)

Authors maintain standalone Markdown and JSON in their own repositories. EngiScrolls reviews independent registry records that pin a repository identity and a full signed commit SHA. GitHub Actions validates approved revisions and packages a static React site for GitHub Pages.

Choose a scroll, review its scope and limitations, then use **Copy for Agent** or download the verified package into your agent environment. Supply your own inputs and authorize operations separately.

With Node.js 20.19 or newer, run `npm ci --ignore-scripts`, `npm run catalog`, and `npm run dev`. Run `npm test` and `npm run build` before proposing platform changes. `npm run test:browser` runs the Chromium suite against the built site; set `ENGISCROLLS_EXPECT_AUTHORING=1` after a networked `npm run catalog` to include the checks that need the real approved packages. Network-backed validation uses `GITHUB_TOKEN` when available. The trust and publication pipeline is described in the [registry operations guide](docs/OPERATIONS.md).

The platform, specification and templates are MIT-licensed. Authors retain ownership and choose licenses that permit the registry to display and distribute approved content. See [governance](GOVERNANCE.md) and [security](SECURITY.md).

## Complete packages

[EngiScroll 2.0.0](specification/v2/README.md) defines a portable source-only package with a standard Agent Skill and a human-readable README. EngiScrolls validates and distributes approved revisions. Agents do the engineering and authoring with [EngiScroll Onboarding](https://github.com/Patternity/engineering-scroll-authoring). The [1.0.0 specification](specification/README.md) remains available.

Validate a local package with `npm run package:validate -- /path/to/scroll` from a reviewed EngiScrolls checkout after installing its locked dependencies. To consume a published scroll, verify the ZIP and inventory, review the requirements and give the package's SKILL.md to your agent in your own authorized workspace.

## Community

[Community Projects](https://patternity.github.io/engiscrolls/#/community) discovers GitHub repositories with the `engiscrolls` topic. See the [community and agent operations guide](specification/v2/community.md) for EngiScroll Feedback, local account-bound permissions and Built with EngiScrolls attribution. The site has no separate accounts.

## Agent Only discovery

The public [Agent Only index](https://patternity.github.io/engiscrolls/agent-only.json)
lists approved revisions and links directly to the integrity-bound package metadata.
See [EngiScroll Specification 2.1.0](https://patternity.github.io/engiscrolls/specification/2.1.0/README.md)
and the [community trust policy](https://patternity.github.io/engiscrolls/specification/2.1.0/community-trust.md).
