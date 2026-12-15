import { StatusMark } from "@haku/ui/components/status-mark";

const examples = [
  { state: "success", label: "Verified" },
  { state: "loading", label: "Checking" },
  { state: "error", label: "Missing" },
  { state: "info", label: "Info" },
  { state: "warning", label: "Attention needed" },
  { state: "neutral", label: "Unchecked" },
] as const;

export function StatusMarkStates() {
  return (
    <>
      {examples.map(({ state, label }) => (
        <StatusMark key={state} state={state}>
          {label}
        </StatusMark>
      ))}
    </>
  );
}
