// PROTOTYPE (#273): contract between the shared mock pages and the two navigation shells. Throwaway; never merge to main.

/** One Primary Domain with what shares its storage and settings. */
export interface PageDomain {
  readonly primaryDomain: string;
  readonly linkedDomains: readonly string[];
  /** Full Mail Account addresses. */
  readonly accounts: readonly string[];
}

/**
 * A page about mail, limited to the given Primary Domains. With one, it shows no domain filter or domain column.
 * With several, it offers both. With none, it shows its empty state.
 */
export interface DomainPageProps {
  readonly domains: readonly PageDomain[];
}

/** A page about the whole Organization. */
export interface OrganizationPageProps {
  readonly organizationName: string;
  readonly domains: readonly PageDomain[];
}
