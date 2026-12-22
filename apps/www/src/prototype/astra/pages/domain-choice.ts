// PROTOTYPE (#273): lets a shell keep one domain choice across the mail pages. Throwaway; never merge to main.
import { createContext, useContext, useState } from "react";

export const ALL_DOMAINS = "All domains";

type DomainChoice = readonly [value: string, change: (value: string) => void];

/** Set by a shell whose pages share one domain filter; without it, each page keeps its own. */
export const DomainChoiceContext = createContext<DomainChoice | null>(null);

export function useDomainChoice(): DomainChoice {
  const shared = useContext(DomainChoiceContext);
  const local = useState(ALL_DOMAINS);
  return shared ?? local;
}
