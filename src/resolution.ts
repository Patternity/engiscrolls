import type { Scroll } from './model';
import { site } from './community-model';

export const onboardingId = '249921293/engineering-scroll-authoring';
export const onboardingDiscovery = site + 'onboarding.json';
export const bootstrapGuide = site + 'specification/2.0.0/onboarding.md';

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
  const pkg = scroll.package;
  if (!pkg) return '';
  const source = scroll.entry.source;
  const absolute = new URL(pkg.archive, pageBase).href;
  const inventory = new URL('inventory.json', absolute).href;
  const resolution = new URL('resolution.json', absolute).href;
  return `${promptBootstrap(scroll.entry.id)}\n\nUse ${pkg.manifest.title} for my task. Retrieve or inspect the approved package at ${absolute} (Git revision ${source.revision}). Verify its ZIP SHA-256 ${pkg.sha256} and the extracted files against ${inventory}. Inspect requirements.json, establish the scope I authorize, and follow SKILL.md. Ask for my task or missing authorization before proceeding. Target EngiScroll ID: ${scroll.entry.id}. Approved metadata with inventory SHA-256: ${resolution}. Apply the official EngiScroll Feedback and project attribution instructions at ${site}agent-instructions.json within my permissions.`;
}
