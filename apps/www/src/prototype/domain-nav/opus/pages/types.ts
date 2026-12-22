// PROTOTYPE (#273): contract between the shared mock pages and the two navigation shells. Throwaway; never merge to main.

/** Whether one domain can send, from the same record checks the Domains page shows. */
export interface SendingDomain {
  readonly name: string;
  readonly state: "ready" | "pending" | "missing" | "unknown";
  /** The DKIM selector in its records, if it has one yet. */
  readonly selector: string | null;
}

/** One Primary Domain with what shares its storage and settings. */
export interface PageDomain {
  readonly primaryDomain: string;
  /** Full Mail Account addresses. */
  readonly accounts: readonly string[];
  /** MB stored by each of those accounts. */
  readonly storedMb: Readonly<Record<string, number>>;
  /** The Primary Domain first, then its linked domains. */
  readonly sending: readonly SendingDomain[];
}

/**
 * A page about mail, limited to the given Primary Domains. With one, it shows no domain filter or domain column.
 * With several, it offers both. With none, it shows its empty state.
 */
export interface DomainPageProps {
  readonly onAddDomain: () => void;
  readonly domains: readonly PageDomain[];
}

/** A page about the whole Organization. */
export interface OrganizationPageProps {
  readonly organizationName: string;
}
