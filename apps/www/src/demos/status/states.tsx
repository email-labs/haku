import { Status } from "@haku/ui/components/status";

const examples = [
  { state: "success", label: "Online" },
  { state: "warning", label: "Degraded" },
  { state: "error", label: "Offline" },
  { state: "info", label: "Maintenance" },
  { state: "neutral", label: "Unknown" },
  { state: "loading", label: "Checking" },
] as const;

export function StatusStates() {
  return (
    <>
      {examples.map(({ state, label }) => (
        <Status key={state} state={state}>
          {label}
        </Status>
      ))}
    </>
  );
}
