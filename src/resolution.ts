import { registry, type Scroll } from './model';
import { site } from './community-model';
import { specDocument } from './spec-version';

export const onboardingId = '249921293/engineering-scroll-authoring';
export const onboardingDiscovery = site + 'onboarding.json';
export const bootstrapGuide = site + specDocument('onboarding.md');

export interface Resolution {
  version: 1;
  id: string;
  release: string;
  revision: string;
  archive: string;
  sha256: string;
  inventory: string;
  inventorySha256: string;
  skill: 'SKILL.md';
}

export function resolutionDirectory(id: string, revision: string, digest: string) {
  return `packages/${id}/${revision}/${digest}/`;
}

export function promptBootstrap(id: string) {
  return id === onboardingId
    ? `This target is EngiScroll Onboarding. Bootstrap it directly from the pinned package below without resolving Onboarding again. Use ${bootstrapGuide} for local verification and storage.`
    : `First resolve EngiScroll Onboarding via ${onboardingDiscovery}. Follow ${bootstrapGuide} to verify and reuse it in ENGISCROLLS_HOME before downloading anything again. Read only the modules needed for the task. Keep the target EngiScroll pinned to the revision below.`;
}

export function agentPrompt(scroll: Scroll, pageBase: string) {
  const certified = scroll.certified;
  if (certified) {
    const bootstrap = scroll.entry.id === onboardingId
      ? 'This target is EngiScroll Onboarding. Bootstrap it directly without resolving Onboarding again.'
      : `Resolve certified Onboarding at ${new URL('certified-onboarding.json', pageBase).href} using the same pinned trust root before applying this task. If the certified Onboarding record is unavailable, inspect the existing approved Onboarding at ${onboardingDiscovery}.`;
    return `${bootstrap}\n\nUse EngiScroll ${certified.id} for my task. Fetch the pinned certificate ${certified.certificate}. Repository ID: ${certified.repositoryId}. Owner ID: ${certified.ownerId}. Git revision: ${certified.revision}. Inventory SHA-256: ${certified.inventorySha256}. In a reviewed, signed checkout of ${registry}, authenticate fresh EngiScrolls trust with the root pinned in scripts/trust/v3-root.json and verify the certificate, its recorded issuance, identity, revision and complete inventory. Run: npx tsx scripts/v3/cli.ts consume ${certified.repositoryId} ${certified.ownerId} CERTIFICATE_JSON pinned online CACHE_DIRECTORY. Reuse its verified local cache. Read requirements.json and SKILL.md, and establish my authorized scope before acting.`;
  }
  const pkg = scroll.package;
  if (!pkg) return '';
  const source = scroll.entry.source;
  const absolute = new URL(pkg.archive, pageBase).href;
  const inventory = new URL('inventory.json', absolute).href;
  const resolution = new URL('resolution.json', absolute).href;
  return `${promptBootstrap(scroll.entry.id)}\n\nUse ${pkg.manifest.title} for my task. Retrieve or inspect the approved package at ${absolute} (Git revision ${source.revision}). Verify its ZIP SHA-256 ${pkg.sha256} and the extracted files against ${inventory}. Inspect requirements.json, establish the scope I authorize, and follow SKILL.md. Ask for my task or missing authorization before proceeding. Target EngiScroll ID: ${scroll.entry.id}. Approved metadata with inventory SHA-256: ${resolution}. Apply the official EngiScroll Feedback and project attribution instructions at ${site}agent-instructions.json within my permissions.`;
}
