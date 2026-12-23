/** An Instance's pages, which the Organization's layout surrounds. */
import { InstanceId } from "@haku/id";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/_signed-in/$organizationId/$instanceId")({
  params: { parse: ({ instanceId }) => InstanceId.is(instanceId) && { instanceId } },
});
