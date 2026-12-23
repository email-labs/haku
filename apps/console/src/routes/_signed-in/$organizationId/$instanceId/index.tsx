/** An Instance's own address, which leads to one of its pages. */
import { Navigate, createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_signed-in/$organizationId/$instanceId/")({
  component: OpeningPage,
});

/** Leads to the page that an Instance opens on. */
function OpeningPage() {
  const params = Route.useParams();
  return <Navigate to="/$organizationId/$instanceId/mail-accounts" params={params} replace />;
}
