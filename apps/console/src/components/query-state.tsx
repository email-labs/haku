import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { Button } from "@haku/ui/components/button";
import { StatusMark } from "@haku/ui/components/status-mark";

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
          Check your connection and that the api service is running, then try again.
        </AlertDescription>
      </Alert>
      <Button variant="outline" className="self-start" onClick={() => void query.refetch()}>
        Try again
      </Button>
    </>
  );
}
