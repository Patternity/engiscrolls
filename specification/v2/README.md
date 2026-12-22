# EngiScroll 2.0.0

EngiScrolls publishes versioned specifications, certifies signed revisions automatically, renders documentation and lets agents verify packages directly from GitHub. Human operators and authorized agents do the engineering. EngiScroll Onboarding teaches agents how to package future knowledge. EngiScrolls has no authoring editor, executable scroll language or execution service.

## Package layout

Use a directory named for the manifest ID when installing as an Agent Skill. A Git repository may hold several packages, each with a separate root.

| Required file | Responsibility |
| --- | --- |
| scroll.json | Package manifest, version, authors, license and resource declarations |
| SKILL.md | Agent Skills entrypoint with concise routing and completion conditions |
| SCROLL.md | Engineering methodology, scope, verification, acceptance and limitations |
| AGENTS.md | Operating instructions for an agent handling the package |
| README.md | Human-facing description and canonical public page |
| LICENSE | Package redistribution terms and any applicable notices |
| requirements.json | Environment, tools, dependencies and capabilities the operator may authorize |

Optional files include CLAUDE.md, inputs.schema.json, Markdown references, SVG assets, text source, scripts, native manifests and lockfiles, templates, tests, and sanitized evidence. Keep installed dependencies, build output and local execution records outside the approved package root. Use . as the package root only when the entire repository tree is a package.

## Versions and validation

The manifest declares schemaVersion 2.0.0 and the exact canonical $schema URL. Its version field is the scroll's own SemVer. An EngiScrolls certificate identifies the package root and the full Git SHA of the certified commit. Requirements and optional execution records have their own 1.0.0 contracts. Schema revisions get new immutable URLs. Existing versions keep their meanings and rendering behavior. The registry uses trusted local schemas and never retrieves an author-specified schema. Input schemas are inert documentation and checked against Draft 2020-12 without resolving external references.

- Manifest: https://patternity.github.io/engiscrolls/schemas/manifest/2.0.0/schema.json
- Requirements: https://patternity.github.io/engiscrolls/schemas/requirements/1.0.0/schema.json
- Execution: https://patternity.github.io/engiscrolls/schemas/execution/1.0.0/schema.json

Package paths use case-distinct ASCII names with letters or digits at the start of each segment, then letters, digits, dot, underscore or hyphen. Maximum path length is 180 characters and depth is eight segments. Reject trailing dots, Windows reserved device names, installed dependencies, hidden paths, path traversal and ambiguous normalization. Markdown may link from one package file to another using relative links resolved within the package root. Use explicit HTTPS for external links and package-local SVG for illustrations. All referenced local resources must be present.

Each package may have up to 96 files, 256 KiB per file and 2 MiB total. Files must be regular Git blobs with valid UTF-8. Symlinks, submodules, binaries, opaque encoded data, compiled outputs, nested archives and unexpected Git object types are forbidden. Source scripts are delivered as inert files. Include a dependency manifest and lockfile where appropriate, and specify the toolchain and external dependencies. Text heuristics catch common payload encodings and control characters but cannot mechanically detect all obfuscation. Maintainers still inspect the content and its licensing.

## Rendering and distribution

| Capability | Manifest 2.0.0 |
| --- | --- |
| Canonical public document | README.md |
| Ordinary Markdown and fenced code | Yes |
| Tables and recognized code highlighting | Yes |
| Package-local SVG and cover | Yes |
| Raw HTML, scripts, custom CSS, frames, video and Mermaid rendering | Disabled |

SVG is restricted to basic shapes, text and non-interactive presentation attributes. Script, external resources, style, events, animation and embedded markup are forbidden. The certificate signs the sorted inventory of every package file with its size and SHA-256 digest. The site and the agent client read files from the certified commit and accept only bytes that match it.

## Agent use

For one-time use, select **Copy for Agent**, paste into your AI agent and describe your task. The copied text pins the repository, the certified revision, the commit that holds the certificate and its SHA-256. An agent with the necessary permissions verifies the certificate and fresh trust, downloads the source archive of the certified revision once, checks every package file against the signed inventory and installs it as an Agent Skill. Select **Copy Link** to share the public EngiScroll page instead.

- Agent Skills: https://agentskills.io/specification
- Codex: https://developers.openai.com/codex/skills
- Claude Code skills: https://code.claude.com/docs/en/skills
- Claude Code memory and imports: https://code.claude.com/docs/en/memory

## Feedback

With the user's consent, report reproducible defects and outdated instructions through the GitHub Issues of the scroll's source repository. Name the certified revision, a sanitized environment, the reproduction, and the expected and observed behavior. Authenticated actions belong to GitHub.

## Optional execution handoff

The operator may create .engiscroll/execution.json, inputs.json, PLAN.md, PROGRESS.md, HANDOFF.md and REPORT.md in the authorized workspace. Store execution state outside a package root. The optional schema records scroll identity, version, pinned revision, archive digest, status, milestones, evidence and time. HANDOFF.md records the objective, environment, decisions, changed files, actual results, unsuccessful approaches, remaining work, risks and the next action. Do not copy secrets or sensitive user data into these files. Do not commit them without authorization. A new agent can read the handoff, re-establish scope with the operator and continue without conversation history.
