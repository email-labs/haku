import { Ledger, LedgerCell, LedgerHeader, LedgerRow } from "@haku/ui/components/ledger";
import { StatusMark } from "@haku/ui/components/status-mark";

export function LedgerNarrow() {
  return (
    <Ledger columns="1fr 9rem" narrowColumns="1fr" className="w-72">
      <LedgerHeader>
        <span>Domain</span>
        <span>Status</span>
      </LedgerHeader>
      {["example.com", "mail.example.org"].map((name) => (
        <LedgerRow key={name}>
          <LedgerCell>
            {name}
            <div className="ledger-narrow-only">
              <StatusMark state="success">Verified</StatusMark>
            </div>
          </LedgerCell>
          <LedgerCell className="ledger-wide-only">
            <StatusMark state="success">Verified</StatusMark>
          </LedgerCell>
        </LedgerRow>
      ))}
    </Ledger>
  );
}
