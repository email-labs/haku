import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { Button } from "@haku/ui/components/button";
import { StatusMark } from "@haku/ui/components/status-mark";
import type { ReactNode } from "react";

import { WhatToTry } from "./what-to-try";

type ReadQuery = { readonly isError: boolean; readonly refetch: () => unknown };

/** Stands in for data that has not arrived: it is loading, or could not be read. */
export function QueryState({ query }: { readonly query: ReadQuery }) {
  return query.isError ? (
    <ReadFailure queries={[query]} />
  ) : (
    <StatusMark state="loading">Loading</StatusMark>
  );
}

/** Says beside data that is shown that it could not be read again, if that is so. */
export function RefreshState({ queries }: { readonly queries: readonly ReadQuery[] }) {
  const failed = queries.filter(({ isError }) => isError);
  return (
    failed.length > 0 && (
      <ReadFailure queries={failed}>What is shown here may be out of date. </ReadFailure>
    )
  );
}

function ReadFailure({
  queries,
  children,
}: {
  readonly queries: readonly ReadQuery[];
  readonly children?: ReactNode;
}) {
  const readAgain = () => {
    for (const query of queries) {
      // Not awaited: the query itself says how the attempt went.
      void query.refetch();
    }
  };
  return (
    <>
      <Alert variant="destructive">
        <AlertTitle>Haku did not answer</AlertTitle>
        <AlertDescription>
          {children}
          <WhatToTry />
        </AlertDescription>
      </Alert>
      <Button variant="outline" className="self-start" onClick={readAgain}>
        Try again
      </Button>
    </>
  );
}
