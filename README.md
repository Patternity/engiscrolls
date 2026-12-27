# EngiScrolls

Reusable engineering knowledge for AI agents, certified automatically and published in its authors' own GitHub repositories. A project of [Patternity](https://github.com/Patternity).

[Catalog](https://engiscrolls.dev/) · [Specification](specification/v2.1/README.md) · [Architecture](docs/v31/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md)

An EngiScroll is a source-only package: a standard Agent Skill, a methodology, requirements and a human-readable README (see [EngiScroll 2.0.0](specification/v2/README.md) and [2.1.0](specification/v2.1/README.md)).

## Publish

1. Commit the package to the default branch of your public repository. Local git, the GitHub web editor and an AI agent's GitHub connector all work. A signature with an OpenPGP key registered on your GitHub account is optional; when present, the certificate records it.
2. Add the `engiscroll` topic to the repository.
3. Open **Submit** on the site and post the command it shows in the certification intake Issue, as the repository owner or an administrator. That comment authorizes the exact commit.

The first time, install the [EngiScrolls Certification GitHub App](https://github.com/apps/engiscrolls-certification) for the repository. Automated CI checks the request and the App opens one pull request with `ENGISCROLL.cert.json`. Merge it and the scroll appears in the catalog. No maintainer approves publication and there is no central registry. See the [policy](docs/v31/POLICY.md) and [EngiScroll Onboarding](https://engiscrolls.dev/#/s/1496461643).

Validate a package locally with `npm run package:validate -- /path/to/scroll`.

## Use

Pick a scroll in the catalog and select **Copy for Agent**. The copied text pins the certified revision and its certificate. An agent verifies both, downloads the source once and installs it after checking every file against the signed inventory:

```sh
npx tsx scripts/v31/cli.ts consume REPOSITORY_ID PACKAGE_ROOT CERTIFICATE_COMMIT CERTIFICATE_SHA256
```

Automated Validation checks the source revision, files, schemas, limits and policy. No person reviews it, and it does not establish correctness, safety or authorship. Review the requirements and authorize operations separately.

## Develop

With Node.js 20.19 or newer:
1. Run `npm ci --ignore-scripts`, then `npm run dev`.
2. Before proposing a change, run `npm test`, `npm run build` and `npm run test:browser`.

The site reads GitHub and the signed trust snapshot in the browser; it keeps no catalog. Operations are described in [docs/v31/OPERATIONS.md](docs/v31/OPERATIONS.md).

The platform, specification and templates are MIT-licensed. Each scroll declares its own license. See [governance](GOVERNANCE.md) and [security](SECURITY.md).
