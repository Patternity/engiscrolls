# Verify and load EngiScroll Onboarding

EngiScroll Onboarding is itself a certified EngiScroll: the repository [Patternity/engineering-scroll-authoring](https://github.com/Patternity/engineering-scroll-authoring), repository ID `1496461643`, package root `.`. Its page is https://patternity.github.io/engiscrolls/#/s/1496461643.

1. Open the page and select **Copy for Agent**, or ask the user for the copied text. It pins the certified revision, the commit that holds the certificate, and the certificate's SHA-256.
2. From a reviewed, signed checkout of [Patternity/engiscrolls](https://github.com/Patternity/engiscrolls), install locked dependencies with `npm ci --ignore-scripts` and run the `consume` command from the copied text. Without a pin, `npx tsx scripts/v31/cli.ts consume 1496461643 . latest` uses the certificate currently published by the repository.
3. The command authenticates fresh trust from `scripts/trust/v31-root.json`, checks revocations and suspensions, downloads the source archive of the certified revision once, verifies every file against the signed inventory and installs it under `ENGISCROLLS_HOME` (default `~/.engiscrolls/`). Later runs reuse the verified files and refuse a silent rollback to an older certificate.
4. Read `SKILL.md`, the mandatory documents it links, and only the modules relevant to the task.

Offline, the command verifies the cached package again and reports freshness as of the last trust snapshot; an expired snapshot never authorizes a new installation. Only verified bytes determine integrity. The operator's task, permissions and runtime constraints govern what may be executed, disclosed or published.
