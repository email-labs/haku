import { Text } from "@haku/ui/components/text";
import {
  Ledger,
  LedgerActions,
  LedgerCell,
  LedgerHeader,
  LedgerRow,
} from "@haku/ui/components/ledger";
import type { StatusState } from "@haku/ui/components/status-glyph";
import { StatusMark } from "@haku/ui/components/status-mark";
import { MoreVerticalSharp } from "pixelarticons/react/MoreVerticalSharp.js";

const domains: { name: string; state: StatusState; word: string; records: number }[] = [
  { name: "example.com", state: "success", word: "Verified", records: 4 },
  { name: "mail.example.org", state: "loading", word: "Pending", records: 2 },
  { name: "haku.example", state: "error", word: "Missing", records: 6 },
];

export function LedgerRows() {
  return (
    <Ledger columns="1fr 9rem 6rem 1rem" minWidth="38rem" className="w-full">
      <LedgerHeader>
        <Text render={<span />} size="xs" tone="muted">
          Domain
        </Text>
        <Text render={<span />} size="xs" tone="muted">
          Status
        </Text>
        <Text render={<span />} size="xs" tone="muted">
          Records
        </Text>
        <span />
      </LedgerHeader>
      {domains.map((domain, index) => (
        <LedgerRow key={domain.name} selected={index === 0}>
          <LedgerCell>{domain.name}</LedgerCell>
          <LedgerCell>
            <StatusMark state={domain.state}>{domain.word}</StatusMark>
          </LedgerCell>
          <Text render={<LedgerCell />} size="sm" tone="muted">
            {domain.records}
          </Text>
          <LedgerActions>
            <Text render={<span className="inline-flex" />} size="sm" tone="muted">
              <MoreVerticalSharp aria-hidden className="size-icon" />
            </Text>
          </LedgerActions>
        </LedgerRow>
      ))}
    </Ledger>
  );
}
