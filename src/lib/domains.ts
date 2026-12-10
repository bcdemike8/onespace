/**
 * Whatever someone typed into a domains box, as bare domains.
 *
 * People paste "https://acme.com/about", "sales@acme.com" and
 * "www.acme.com, acme.co.uk" in roughly equal measure, and a domain that
 * doesn't match exactly is a client whose meetings never arrive - a failure
 * nobody notices for a month. So be generous here rather than strict.
 *
 * Its own module rather than sitting with the actions that use it: every
 * export from a "use server" file has to be an async server action, and this
 * is neither.
 */
export function parseDomains(input: string | null | undefined): string[] {
  if (!input) return [];
  return [
    ...new Set(
      input
        .split(/[\s,;]+/)
        .map((x) => x.trim().toLowerCase())
        .filter(Boolean)
        .map((x) => x.replace(/^https?:\/\//, "").split("/")[0])
        .map((x) => (x.includes("@") ? x.slice(x.lastIndexOf("@") + 1) : x))
        .map((x) => x.replace(/^www\./, "")),
    ),
  ].filter((x) =>
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(x),
  );
}

/**
 * An account's email domains, the primary one first.
 *
 * Every domain matches meetings and mail equally - this is for showing them,
 * not for matching. The primary is the one the account's website is on
 * ("https://www.acme.com" or "go.acme.com" both make acme.com primary); with
 * no website, or a website on none of them, it is the one added first. The
 * rest follow alphabetically.
 */
export function primaryFirst<T extends { domain: string; createdAt?: Date }>(
  website: string | null | undefined,
  domains: T[],
): { primary: T | null; others: T[] } {
  if (domains.length === 0) return { primary: null, others: [] };

  const host = parseDomains(website)[0] ?? null;
  const onWebsite = host
    ? domains.find((d) => host === d.domain || host.endsWith(`.${d.domain}`))
    : undefined;
  const firstAdded = [...domains].sort(
    (a, b) =>
      (a.createdAt?.getTime() ?? 0) - (b.createdAt?.getTime() ?? 0) ||
      a.domain.localeCompare(b.domain),
  )[0];

  const primary = onWebsite ?? firstAdded;
  const others = domains
    .filter((d) => d !== primary)
    .sort((a, b) => a.domain.localeCompare(b.domain));
  return { primary, others };
}

/**
 * What "This is a client" says once a domain is on an account.
 *
 * Says what the account already had, so nobody wonders whether the new
 * domain replaced the old one. It didn't: an account keeps every domain, and
 * all of them match.
 *
 * @param already The account's domains before this one, primary first.
 */
export function addedMessage(
  domain: string,
  account: string,
  already: string[],
  created: boolean,
): string {
  if (created) return `${account} created, with ${domain} as its email domain.`;
  if (already.length === 0) return `${domain} added to ${account} - its first email domain.`;
  const shown =
    already.length <= 3
      ? listed(already)
      : `${already.slice(0, 2).join(", ")} and ${already.length - 2} more`;
  return `${domain} added to ${account} alongside ${shown}.`;
}

function listed(items: string[]): string {
  return items.length <= 1
    ? items.join("")
    : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}
