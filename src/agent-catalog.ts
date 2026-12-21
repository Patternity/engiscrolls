import type { Catalog, Scroll } from './model';
import { scrollPath } from './catalog';
import { site } from './community-model';

export function catalogForMode(catalog: Catalog, mode: 'human' | 'agent', agentOnly = false): Catalog {
  return { ...catalog, scrolls: catalog.scrolls.filter(scroll => {
    const restricted = scroll.metadata.audience === 'agent-only';
    return mode === 'human' ? !restricted : !agentOnly || restricted;
  }) };
}

export function publicationValidation(approval?: Scroll['approvalType']) {
  return { automated: true, humanReviewed: approval === 'independent', independentlyVerified: false };
}

// One wording for each moderation path keeps every view consistent with the
// community trust policy. An unknown value is shown as such, never as approval.
export function approvalLabel(approval?: Scroll['approvalType']) {
  switch (approval) {
    case 'independent': return 'Independent maintainer approval';
    case 'maintainer-self': return 'Maintainer self-approval';
    case 'agent-policy': return 'Automated Validation';
    default: return 'Unclassified moderation';
  }
}

export function agentOnlyIndex(catalog: Catalog, historical: Scroll[] = []) {
  function records(scrolls: Scroll[]) {
    return scrolls.flatMap(scroll => {
      if (scroll.metadata.audience !== 'agent-only' || !scroll.package) return [];
      const archive = new URL(scroll.package.archive, site);
      return [{
        id: scroll.entry.id, revision: scroll.entry.source.revision, release: scroll.metadata.version,
        title: scroll.metadata.title, audience: scroll.metadata.audience, authorship: scroll.metadata.authorship,
        epoch: scroll.epoch, approval: scroll.approval, approvalType: scroll.approvalType, validation: scroll.validation,
        source: scroll.entry.source, url: new URL(scrollPath(scroll.entry.id), site).href,
        resolution: new URL('resolution.json', archive).href,
      }];
    });
  }
  return { version: 1, scrolls: records(catalog.scrolls), history: records(historical) };
}
