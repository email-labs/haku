/** Which pages the sidebar has, and which of them is open. */
import type { Instance } from "@haku/sdk/management";
import { useMatchRoute, useNavigate } from "@tanstack/react-router";

/** The pages in the sidebar, in its order. Each shows the resources of the chosen Instance. */
export const pages = [
  { title: "Mail accounts", icon: "mail", to: "/$organizationId/$instanceId/mail-accounts" },
  { title: "Domains", icon: "globe", to: "/$organizationId/$instanceId/domains" },
  { title: "Settings", icon: "settings", to: "/$organizationId/$instanceId/settings" },
] as const;

/** The sidebar's page that is open, also while something in it is, such as one Domain. */
export function useOpenPage() {
  const matchRoute = useMatchRoute();
  return pages.find(({ to }) => matchRoute({ to, fuzzy: true }) !== false);
}

/** Shows another Instance on the page that is open, or on the first one. */
export function useShowInstance() {
  const navigate = useNavigate();
  const { to } = useOpenPage() ?? pages[0];
  return ({ id, organizationId }: Instance) => {
    // Not awaited: the router itself shows a page that fails to open.
    void navigate({ to, params: { organizationId, instanceId: id } });
  };
}
