import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { Button } from "@haku/ui/components/button";
import { StatusMark } from "@haku/ui/components/status-mark";

import { WhatToTry } from "./what-to-try";

/** Stands in for data that has not arrived: it is loading, or could not be read. */
export function QueryState({ query }: { query: { isError: boolean; refetch: () => unknown } }) {
  if (!query.isError) {
    return <StatusMark state="loading">Loading</StatusMark>;
  }
  return (
    <>
      <Alert variant="destructive">
        <AlertTitle>Haku did not answer</AlertTitle>
        <AlertDescription>
          <WhatToTry />
        </AlertDescription>
      </Alert>
      {/* Not awaited: the query itself says how the attempt went. */}
      <Button variant="outline" className="self-start" onClick={() => void query.refetch()}>
        Try again
      </Button>
    </>
  );
}
