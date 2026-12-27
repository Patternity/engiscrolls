# Contributing

## Publish an EngiScroll

EngiScrolls are not submitted to this repository. Publish in your own public repository and request certification:

1. Prepare a package that follows [EngiScroll 2.1.0](specification/v2.1/README.md). [EngiScroll Onboarding](https://engiscrolls.dev/#/s/1496461643) guides an agent through authoring.
2. Validate it with `npm run package:validate -- /path/to/package`.
3. Commit it to the default branch. Signing the commit with the OpenPGP key registered on your GitHub account (`git commit -S`) is optional and recorded in the certificate when present.
4. Add the `engiscroll` topic to the repository.
5. Open **Submit** on the site, check the exact commit and post the command it shows in the certification intake Issue. The comment authorizes that commit.
6. The first time, install the EngiScrolls Certification GitHub App for the repository. Merge the pull request it opens.

Only the repository owner or an administrator can request certification. Each new version repeats steps 2, 3, 5 and 6. See the [certification policy](docs/v31/POLICY.md) for the checks and every possible result.

## Change the platform

Open a pull request against `main`. Describe the verification and any effect on trust boundaries. Run `npm test`, `npm run build` and `npm run test:browser` first. Commits are signed.
