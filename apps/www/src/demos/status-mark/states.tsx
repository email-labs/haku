import { StatusMark } from "@haku/ui/components/status-mark";

const words = {
  success: "Verified",
  loading: "Checking",
  error: "Missing",
  info: "Info",
} as const;

export function StatusMarkStates() {
  return (
    <>
      {(["success", "loading", "error", "info"] as const).map((state) => (
        <StatusMark key={state} state={state}>
          {words[state]}
        </StatusMark>
      ))}
    </>
  );
}
