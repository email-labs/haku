// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@haku/ui/components/alert-dialog";
import { Button } from "@haku/ui/components/button";
import { CopyField } from "@haku/ui/components/copy-field";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@haku/ui/components/dialog";
import {
  Empty,
  EmptyArt,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@haku/ui/components/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@haku/ui/components/field";
import { Glyph } from "@haku/ui/components/glyph";
import { Input } from "@haku/ui/components/input";
import { LedgerCell, LedgerHeader, LedgerRow } from "@haku/ui/components/ledger";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haku/ui/components/select";
import { Text } from "@haku/ui/components/text";
import { useRef, useState } from "react";

import { ChoiceCards } from "../choice-cards";
import { FlushLedger, NARROW_ONLY, WIDE_ONLY } from "../flush-ledger";
import { PageHeading, Scope } from "../page-heading";
import { seededHex } from "./mock-utils";
import type { OrganizationPageProps } from "./types";

const KEY_ART = String.raw`
   ____
  /    \_____________
 |  ()  ___________  |
  \____/        |_||_|`;

type Access = "read" | "full";

interface ApiKey {
  readonly id: string;
  readonly name: string;
  readonly access: Access;
  readonly created: string;
  readonly used: string;
  /** The day it stops working, or null when it never does. */
  readonly expiry: string | null;
}

const ACCESS = [
  { value: "read", title: "Read", description: "Lists domains, mail accounts and settings." },
  { value: "full", title: "Full", description: "Also creates, changes and deletes them." },
] as const;

const EXPIRIES = [
  { value: "none", label: "No expiry", days: null },
  { value: "30", label: "30 days", days: 30 },
  { value: "90", label: "90 days", days: 90 },
  { value: "365", label: "1 year", days: 365 },
] as const;

const DAY = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });

function dayAfter(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return DAY.format(date);
}

const expiryOf = ({ expiry }: ApiKey) => (expiry ? `Expires ${expiry}` : "No expiry");

const SAMPLE_KEYS: readonly Omit<ApiKey, "id">[] = [
  { name: "Provisioning", access: "full", created: "12 Mar 2026", used: "2m ago", expiry: null },
  { name: "Usage reports", access: "read", created: "19 Apr 2026", used: "34m ago", expiry: null },
  { name: "Domain monitor", access: "read", created: "3 Jun 2026", used: "1h ago", expiry: null },
  {
    name: "Release pipeline",
    access: "full",
    created: "24 Sep 2026",
    used: "1d ago",
    expiry: "1 Mar 2027",
  },
  {
    name: "Audit export",
    access: "read",
    created: "10 Nov 2026",
    used: "6d ago",
    expiry: "31 Jan 2027",
  },
];

function CreateKeyForm({
  organizationName,
  onCancel,
  onCreate,
}: {
  organizationName: string;
  onCancel: () => void;
  onCreate: (key: Pick<ApiKey, "name" | "access" | "expiry">) => void;
}) {
  const [name, setName] = useState("");
  const [access, setAccess] = useState<Access>("read");
  const [expires, setExpires] = useState<string>("none");
  const expiry = EXPIRIES.find((each) => each.value === expires) ?? EXPIRIES[0];
  const lastDay = expiry.days === null ? null : dayAfter(expiry.days);

  return (
    <form
      className="grid min-w-0 gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim()) onCreate({ name: name.trim(), access, expiry: lastDay });
      }}
    >
      <DialogHeader>
        <DialogTitle>Create API key</DialogTitle>
        <DialogDescription>Works in {organizationName} only.</DialogDescription>
      </DialogHeader>
      <FieldGroup className="gap-6">
        <Field>
          <FieldLabel htmlFor="api-key-name">Name</FieldLabel>
          <Input
            id="api-key-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Usage reports"
            autoComplete="off"
          />
        </Field>
        <ChoiceCards legend="Access" options={ACCESS} value={access} onChange={setAccess} />
        <Field>
          <FieldLabel htmlFor="api-key-expiry">Expiry</FieldLabel>
          <Select value={expires} onValueChange={(next) => setExpires(next ?? "none")}>
            <SelectTrigger id="api-key-expiry" aria-describedby="api-key-expiry-date">
              <SelectValue>{expiry.label}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              {EXPIRIES.map((each) => (
                <SelectItem key={each.value} value={each.value}>
                  {each.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <FieldDescription id="api-key-expiry-date" aria-live="polite">
            {lastDay ? `Stops working on ${lastDay}.` : "Works until you revoke it."}
          </FieldDescription>
        </Field>
      </FieldGroup>
      <DialogFooter>
        <Button variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit" disabled={!name.trim()}>
          Create API key
        </Button>
      </DialogFooter>
    </form>
  );
}

export function ApiKeysPage({ organizationName }: OrganizationPageProps) {
  const [open, setOpen] = useState(false);
  /** The new key, on show once. It outlives `open` so it does not vanish while the dialog closes. */
  const [secret, setSecret] = useState<string | null>(null);
  const sequence = useRef(0);
  const [keys, setKeys] = useState<readonly ApiKey[]>(() =>
    SAMPLE_KEYS.map((key) => ({ ...key, id: `hk_${seededHex(organizationName + key.name, 8)}` })),
  );
  const openForm = () => {
    setSecret(null);
    setOpen(true);
  };

  return (
    <div className="flex min-w-0 flex-col gap-8">
      <PageHeading
        page="api-keys"
        title="API keys"
        scope={<Scope>{organizationName}</Scope>}
        actions={
          keys.length > 0 && (
            <Button onClick={openForm}>
              <Glyph name="plus" data-icon="inline-start" />
              Create API key
            </Button>
          )
        }
      />
      {keys.length === 0 ? (
        <Empty className="border border-dashed border-border p-10">
          <EmptyArt>{KEY_ART}</EmptyArt>
          <EmptyHeader>
            <EmptyTitle>No API keys yet</EmptyTitle>
            <EmptyDescription>Create one to use the management API or the CLI.</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={openForm}>
              <Glyph name="plus" data-icon="inline-start" />
              Create API key
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <FlushLedger columns="1fr 9rem 7rem 6rem" narrowColumns="1fr auto">
          <LedgerHeader>
            {["Name", "Created", "Last used"].map((heading) => (
              <Text key={heading} render={<span />} size="xs" tone="muted">
                {heading}
              </Text>
            ))}
            <span />
          </LedgerHeader>
          {keys.map((key) => (
            <LedgerRow key={key.id}>
              <LedgerCell>
                <Text size="sm" tone="foreground" render={<div />} className="truncate">
                  {key.name}
                </Text>
                <Text variant="caption" render={<div />}>
                  {key.id}… · {ACCESS.find((each) => each.value === key.access)?.title}
                </Text>
                <Text variant="caption" render={<div />} className={NARROW_ONLY}>
                  {expiryOf(key)}
                </Text>
                <Text variant="caption" render={<div />} className={NARROW_ONLY}>
                  {key.used === "never" ? "Never used" : `Last used ${key.used}`}
                </Text>
              </LedgerCell>
              <LedgerCell className={WIDE_ONLY}>
                <Text variant="caption" render={<div />}>
                  {key.created}
                </Text>
                <Text variant="caption" render={<div />}>
                  {expiryOf(key)}
                </Text>
              </LedgerCell>
              <Text variant="caption" render={<LedgerCell className={WIDE_ONLY} />}>
                {key.used}
              </Text>
              <LedgerCell className="flex justify-end">
                <AlertDialog>
                  <AlertDialogTrigger
                    render={
                      <Button variant="destructive" size="sm" aria-label={`Revoke ${key.name}`} />
                    }
                  >
                    Revoke
                  </AlertDialogTrigger>
                  <AlertDialogContent className="wrap-anywhere">
                    <AlertDialogHeader>
                      <AlertDialogTitle>Revoke {key.name}?</AlertDialogTitle>
                      <AlertDialogDescription>
                        Applications using this key will lose access immediately.
                      </AlertDialogDescription>
                    </AlertDialogHeader>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction
                        onClick={() => setKeys((now) => now.filter((each) => each.id !== key.id))}
                      >
                        Revoke
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
              </LedgerCell>
            </LedgerRow>
          ))}
        </FlushLedger>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          {secret === null ? (
            <CreateKeyForm
              organizationName={organizationName}
              onCancel={() => setOpen(false)}
              onCreate={(created) => {
                const token = `hk_${seededHex(`${organizationName}-mock-${sequence.current++}`, 32)}`;
                setSecret(token);
                setKeys((now) => [
                  { ...created, id: token.slice(0, 11), created: "today", used: "never" },
                  ...now,
                ]);
              }}
            />
          ) : (
            <>
              <DialogHeader>
                <DialogTitle>Copy your API key</DialogTitle>
                <DialogDescription>You won’t see this key again.</DialogDescription>
              </DialogHeader>
              <CopyField label="API key" value={secret} />
              <DialogFooter>
                <Button onClick={() => setOpen(false)}>Done</Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
