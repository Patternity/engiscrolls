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
