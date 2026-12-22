/** First-run setup, which opens only through the setup link. */
import { BadRequestError, ConflictError, NotFoundError } from "@haku/sdk/errors";
import { usePrefersReducedMotion } from "@haku/ui/lib/dither/motion";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Navigate, createFileRoute, useLocation } from "@tanstack/react-router";
import { useCallback, useState } from "react";

import { management } from "../api";
import { CenteredPage } from "../components/centered-page";
import { QueryState } from "../components/query-state";
import { sessionQuery, statusQuery } from "../queries";
import { noAnswers } from "../setup/answers";
import { SetupFlow } from "../setup/flow";
import { Intro } from "../setup/intro";
import { AlreadySetUp, FindSetupLink } from "../setup/link-pages";

export const Route = createFileRoute("/setup")({
  head: () => ({ meta: [{ title: "Set up | Haku console" }] }),
  component: SetupPage,
});

function SetupPage() {
  const fragment = useLocation({ select: ({ href }) => href.split("#")[1] ?? "" });
  const token = new URLSearchParams(fragment).get("token") ?? "";
  // Kept here, so they outlive a link that is replaced and opened again in this tab.
  const [answers, setAnswers] = useState(noAnswers);
  const [welcomed, setWelcomed] = useState(false);
  const welcome = useCallback(() => setWelcomed(true), []);
  const reducedMotion = usePrefersReducedMotion();

  const status = useQuery(statusQuery);
  const link = useQuery({
    queryKey: ["setup-link", token],
    queryFn: async () => {
      await management().setup.lookUp({ payload: { token } });
      return "works";
    },
    enabled: token !== "",
    staleTime: Infinity,
    placeholderData: keepPreviousData,
  });

  const done =
    link.error instanceof ConflictError || (token === "" && status.data?.setupComplete === true);
  const session = useQuery({ ...sessionQuery, enabled: done });

  if (done && session.data) {
    // The Administrator reloaded after setup. The home page has the records they were publishing.
    return <Navigate to="/" replace />;
  }
  if (done && !session.isPending) {
    return <AlreadySetUp />;
  }
  if (link.error instanceof NotFoundError || link.error instanceof BadRequestError) {
    return <FindSetupLink refused />;
  }
  if (token === "" && status.data?.setupComplete === false) {
    return <FindSetupLink refused={false} />;
  }
  if (done || token === "" || link.data === undefined) {
    const awaited = token === "" ? status : link;
    return (
      <CenteredPage title="Set up Haku">
        <QueryState query={done ? session : awaited} />
      </CenteredPage>
    );
  }
  return welcomed || reducedMotion ? (
    <SetupFlow token={token} answers={answers} onChange={setAnswers} />
  ) : (
    <Intro onDone={welcome} />
  );
}
