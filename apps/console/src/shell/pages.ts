/** Which pages the sidebar has, and which of them is open. */
import { useMatchRoute } from "@tanstack/react-router";

/** The pages in the sidebar, in its order. Each shows the resources of the chosen Instance. */
export const pages = [
  { title: "Domains", icon: "globe", to: "/$organizationId/$instanceId/domains" },
] as const;

/** The sidebar's page that is open, also while something in it is, such as one Domain. */
export function useOpenPage() {
  const matchRoute = useMatchRoute();
  return pages.find(({ to }) => matchRoute({ to, fuzzy: true }) !== false);
}
