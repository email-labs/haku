import { StatusMark } from "@haku/ui/components/status-mark";

/** Says, while `busy`, that something is being deleted. */
export function Deleting({ name, busy }: { readonly name: string; readonly busy: boolean }) {
  return (
    <output className="empty:hidden">
      {busy && (
        <StatusMark state="loading">
          <span className="min-w-0 wrap-anywhere">Deleting {name}</span>
        </StatusMark>
      )}
    </output>
  );
}
