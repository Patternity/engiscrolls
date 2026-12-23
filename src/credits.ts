import credits from './credits.json' with { type: 'json' };
import { safeLink } from './catalog';

export type Credit = { author: string; url: string };

/** A credit needs an author and an HTTPS link; anything else shows nothing. */
export function creditFrom(entry: { author: string; url: string }): Credit | undefined {
  const author = entry.author.trim();
  const url = safeLink(entry.url);
  return author && url ? { author, url } : undefined;
}

/** Design credit shown in the footer of every page, configured in credits.json. */
export const designCredit = creditFrom(credits.design);
