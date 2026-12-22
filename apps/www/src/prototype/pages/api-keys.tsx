// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@haku/ui/components/alert-dialog";
import { Badge } from "@haku/ui/components/badge";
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
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from "@haku/ui/components/empty";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@haku/ui/components/field";
import { Glyph } from "@haku/ui/components/glyph";
import { Input } from "@haku/ui/components/input";
import {
  Ledger,
  LedgerActions,
  LedgerCell,
  LedgerHeader,
  LedgerRow,
} from "@haku/ui/components/ledger";
import { SegmentedControl } from "@haku/ui/components/segmented-control";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@haku/ui/components/select";
import { Text } from "@haku/ui/components/text";
import { useState } from "react";
import { toast } from "sonner";
import { domainsScopeKey, seededHex } from "./mock-utils";
import type { OrganizationPageProps, PageDomain } from "./types";

type AccessLevel = "full" | "read-only";

interface ApiKeyItem {
  id: string;
  name: string;
  prefix: string;
  access: AccessLevel;
  /** "org" for whole Organization, or a Primary Domain name. */
  scope: string;
  createdAt: string;
  lastUsed: string;
}

const ACCESS_OPTIONS = [
  { value: "full", label: "Full" },
  { value: "read-only", label: "Read-only" },
];

function buildInitialKeys(
  organizationName: string,
  domains: readonly PageDomain[],
): ApiKeyItem[] {
  const firstDomain = domains[0]?.primaryDomain;
  const seed = organizationName.toLowerCase();
  const keys: ApiKeyItem[] = [
    {
      id: "key-1",
      name: "Production CLI",
      prefix: `hk_live_${seededHex(`${seed}:1`, 6)}`,
      access: "full",
      scope: "org",
      createdAt: "Nov 12, 2026",
      lastUsed: "14m ago",
    },
    {
      id: "key-2",
      name: "Provisioning worker",
      prefix: `hk_live_${seededHex(`${seed}:2`, 6)}`,
      access: "full",
      scope: firstDomain ?? "org",
      createdAt: "Nov 28, 2026",
      lastUsed: "3h ago",
    },
    {
      id: "key-3",
      name: "Metrics export",
      prefix: `hk_live_${seededHex(`${seed}:3`, 6)}`,
      access: "read-only",
      scope: "org",
      createdAt: "Dec 09, 2026",
      lastUsed: "2d ago",
    },
  ];
  return keys;
}

function ApiKeysBody({ organizationName, domains }: OrganizationPageProps) {
  const [keys, setKeys] = useState<ApiKeyItem[]>(() =>
    buildInitialKeys(organizationName, domains),
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newAccess, setNewAccess] = useState<AccessLevel>("full");
  const [newScope, setNewScope] = useState("org");
  const [createdSecret, setCreatedSecret] = useState<string | null>(null);
  const [revokeTarget, setRevokeTarget] = useState<ApiKeyItem | null>(null);
  const [counter, setCounter] = useState(4);

  function openCreateDialog() {
    setNewName("");
    setNewAccess("full");
    setNewScope("org");
    setCreatedSecret(null);
    setCreateOpen(true);
  }

  function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed) return;
    const seq = counter;
    setCounter((c) => c + 1);
    const prefix = `hk_live_${seededHex(`${organizationName}:${trimmed}:${seq}`, 6)}`;
    const fullSecret = `${prefix}_${seededHex(`${organizationName}:secret:${seq}`, 24)}`;

    const nextKey: ApiKeyItem = {
      id: `key-${seq}`,
      name: trimmed,
      prefix,
      access: newAccess,
      scope: newScope,
      createdAt: "Just now",
      lastUsed: "Never",
    };

    setKeys((prev) => [nextKey, ...prev]);
    setCreatedSecret(fullSecret);
    toast.success(`API key "${trimmed}" created`);
  }

  function handleRevoke() {
    if (!revokeTarget) return;
    const removed = revokeTarget;
    setKeys((prev) => prev.filter((item) => item.id !== removed.id));
    setRevokeTarget(null);
    toast.success(`API key "${removed.name}" revoked`);
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Text variant="muted" size="xs">
          Authenticate CLI and management API requests for {organizationName}.
        </Text>
        <Button onClick={openCreateDialog}>
          <Glyph name="plus" data-icon="inline-start" />
          Create API key
        </Button>
      </div>

      {keys.length === 0 ? (
        <Empty className="border border-dashed border-border p-10">
          <EmptyHeader>
            <EmptyTitle>No API keys</EmptyTitle>
            <EmptyDescription>
              Create an API key to call the management API or CLI for {organizationName}.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={openCreateDialog}>
              <Glyph name="plus" data-icon="inline-start" />
              Create API key
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <Ledger
          columns="minmax(8rem, 1.2fr) 9rem minmax(8rem, 1.2fr) 6.5rem 5rem 6rem"
          minWidth="46rem"
        >
          <LedgerHeader>
            <div>Name</div>
            <div>Key prefix</div>
            <div>Access</div>
            <div>Created</div>
            <div>Last used</div>
            <div />
          </LedgerHeader>
          {keys.map((item) => (
            <LedgerRow key={item.id}>
              <LedgerCell>
                <Text size="xs" tone="foreground">
                  {item.name}
                </Text>
              </LedgerCell>
              <LedgerCell>
                <Text variant="code">{item.prefix}…</Text>
              </LedgerCell>
              <LedgerCell>
                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge variant="outline">
                    {item.access === "full" ? "Full" : "Read-only"}
                  </Badge>
                  <Text variant="caption">
                    {item.scope === "org" ? "Whole organization" : item.scope}
                  </Text>
                </div>
              </LedgerCell>
              <LedgerCell>
                <Text variant="caption" numeric>
                  {item.createdAt}
                </Text>
              </LedgerCell>
              <LedgerCell>
                <Text variant="caption" numeric>
                  {item.lastUsed}
                </Text>
              </LedgerCell>
              <LedgerActions>
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => setRevokeTarget(item)}
                >
                  Revoke
                </Button>
              </LedgerActions>
            </LedgerRow>
          ))}
        </Ledger>
      )}

      <Dialog
        open={createOpen}
        onOpenChange={(open) => {
          if (!open && createdSecret !== null) return;
          setCreateOpen(open);
        }}
      >
        <DialogContent showCloseButton={createdSecret === null}>
          {createdSecret === null ? (
            <form onSubmit={handleCreate} className="flex flex-col gap-4">
              <DialogHeader>
                <DialogTitle>Create API key</DialogTitle>
                <DialogDescription>
                  The secret is shown once after creation.
                </DialogDescription>
              </DialogHeader>

              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="api-key-name">Name</FieldLabel>
                  <Input
                    id="api-key-name"
                    required
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    placeholder="Deploy CI"
                  />
                </Field>

                <Field>
                  <FieldLabel>Access</FieldLabel>
                  <SegmentedControl
                    aria-label="Access level"
                    options={ACCESS_OPTIONS}
                    value={newAccess}
                    onValueChange={(value) => {
                      if (value === "full" || value === "read-only") {
                        setNewAccess(value);
                      }
                    }}
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor="api-key-scope">Scope</FieldLabel>
                  <Select value={newScope} onValueChange={(v) => setNewScope(v ?? "org")}>
                    <SelectTrigger id="api-key-scope" className="w-full">
                      <SelectValue>{newScope === "org" ? "Whole organization" : newScope}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="org">Whole organization</SelectItem>
                      {domains.map((d) => (
                        <SelectItem key={d.primaryDomain} value={d.primaryDomain}>
                          {d.primaryDomain}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <FieldDescription>
                    Limit this key to a single domain or grant access across {organizationName}.
                  </FieldDescription>
                </Field>
              </FieldGroup>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setCreateOpen(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={!newName.trim()}>
                  Create key
                </Button>
              </DialogFooter>
            </form>
          ) : (
            <div className="flex flex-col gap-4">
              <DialogHeader>
                <DialogTitle>API key created</DialogTitle>
                <DialogDescription>
                  Store this key in your password manager or secrets store now.
                </DialogDescription>
              </DialogHeader>

              <Alert variant="warning">
                <AlertTitle>Shown once</AlertTitle>
                <AlertDescription>
                  Haku stores only a hash of this key. You will not be able to view it again.
                </AlertDescription>
              </Alert>

              <CopyField label="API key" value={createdSecret} />

              <DialogFooter>
                <Button
                  onClick={() => {
                    setCreatedSecret(null);
                    setCreateOpen(false);
                  }}
                >
                  Done
                </Button>
              </DialogFooter>
            </div>
          )}
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={revokeTarget !== null}
        onOpenChange={(open) => !open && setRevokeTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke {revokeTarget?.name}</AlertDialogTitle>
            <AlertDialogDescription>
              Requests using <Text variant="code">{revokeTarget?.prefix}…</Text> will fail
              immediately. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleRevoke}>
              Revoke key
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Page body only: the navigation shell draws the page title. */
export function ApiKeysPage(props: OrganizationPageProps) {
  return (
    <ApiKeysBody
      key={domainsScopeKey(props.domains, `api-keys:${props.organizationName}`)}
      {...props}
    />
  );
}
