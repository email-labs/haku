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
} from "@haku/ui/components/alert-dialog";
import { Badge } from "@haku/ui/components/badge";
import { Button } from "@haku/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@haku/ui/components/dialog";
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
import { Text } from "@haku/ui/components/text";
import { useState } from "react";
import { toast } from "sonner";
import { domainsScopeKey, slugifyName } from "./mock-utils";
import type { OrganizationPageProps, PageDomain } from "./types";

type UserRole = "Owner" | "Administrator";

interface OrgUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  lastSignIn: string;
  protected?: boolean;
}

const ROLE_OPTIONS = [
  { value: "Owner", label: "Owner" },
  { value: "Administrator", label: "Administrator" },
];

function buildInitialUsers(
  organizationName: string,
  domains: readonly PageDomain[],
): OrgUser[] {
  const domain = domains[0]?.primaryDomain ?? `${slugifyName(organizationName)}.example`;
  const orgSlug = slugifyName(organizationName);
  return [
    {
      id: "user-admin",
      name: "Ada Moreno",
      email: "ada@northwind.io",
      role: "Administrator",
      lastSignIn: "8m ago",
      protected: true,
    },
    {
      id: "user-owner",
      name: "Elena Navarro",
      email: `elena@${domain}`,
      role: "Owner",
      lastSignIn: "2h ago",
    },
    {
      id: "user-ops",
      name: "Tomás Vidal",
      email: `ops@${orgSlug}.io`,
      role: "Owner",
      lastSignIn: "4d ago",
    },
  ];
}

function UsersBody({ organizationName, domains }: OrganizationPageProps) {
  const [users, setUsers] = useState<OrgUser[]>(() =>
    buildInitialUsers(organizationName, domains),
  );
  const [addOpen, setAddOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<UserRole>("Owner");
  const [removeTarget, setRemoveTarget] = useState<OrgUser | null>(null);
  const [seq, setSeq] = useState(1);

  function openAddDialog() {
    setName("");
    setEmail("");
    setRole("Owner");
    setAddOpen(true);
  }

  function handleAdd(event: React.FormEvent) {
    event.preventDefault();
    const trimmedName = name.trim();
    const trimmedEmail = email.trim();
    if (!trimmedName || !trimmedEmail) return;
    const nextSeq = seq;
    setSeq((n) => n + 1);
    setUsers((prev) => [
      ...prev,
      {
        id: `user-${nextSeq}`,
        name: trimmedName,
        email: trimmedEmail,
        role,
        lastSignIn: "Never",
      },
    ]);
    setAddOpen(false);
    toast.success(`${trimmedName} added to ${organizationName}`);
  }

  function handleRemove() {
    if (!removeTarget) return;
    const removed = removeTarget;
    setUsers((prev) => prev.filter((u) => u.id !== removed.id));
    setRemoveTarget(null);
    toast.success(`${removed.name} removed from ${organizationName}`);
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Text variant="muted" size="xs" className="max-w-xl">
          Users sign in to the console, API and CLI to manage {organizationName}. They are not Mail
          Accounts and do not receive a mailbox on your domains.
        </Text>
        <Button onClick={openAddDialog}>
          <Glyph name="plus" data-icon="inline-start" />
          Add user
        </Button>
      </div>

      <Ledger
        columns="minmax(8rem, 1.2fr) minmax(11rem, 1.5fr) 8rem 6rem 7rem"
        minWidth="42rem"
      >
        <LedgerHeader>
          <div>Name</div>
          <div>Email</div>
          <div>Role</div>
          <div>Last sign-in</div>
          <div />
        </LedgerHeader>
        {users.map((user) => (
          <LedgerRow key={user.id}>
            <LedgerCell>
              <Text size="xs" tone="foreground">
                {user.name}
              </Text>
            </LedgerCell>
            <LedgerCell>
              <Text variant="caption">{user.email}</Text>
            </LedgerCell>
            <LedgerCell>
              <Badge variant="outline">{user.role}</Badge>
            </LedgerCell>
            <LedgerCell>
              <Text variant="caption" numeric>
                {user.lastSignIn}
              </Text>
            </LedgerCell>
            <LedgerActions>
              {user.protected ? (
                <Text variant="caption">You</Text>
              ) : (
                <Button
                  variant="destructive"
                  size="sm"
                  onClick={() => setRemoveTarget(user)}
                >
                  Remove
                </Button>
              )}
            </LedgerActions>
          </LedgerRow>
        ))}
      </Ledger>

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <form onSubmit={handleAdd} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Add user</DialogTitle>
              <DialogDescription>
                Grant console, API and CLI access to {organizationName}. This does not create a
                Mail Account.
              </DialogDescription>
            </DialogHeader>

            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="user-name">Name</FieldLabel>
                <Input
                  id="user-name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Alex Rivera"
                />
              </Field>

              <Field>
                <FieldLabel htmlFor="user-email">Email</FieldLabel>
                <Input
                  id="user-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="alex@example.com"
                />
                <FieldDescription>Used to send Sign-in Links.</FieldDescription>
              </Field>

              <Field>
                <FieldLabel>Role</FieldLabel>
                <SegmentedControl
                  aria-label="User role"
                  options={ROLE_OPTIONS}
                  value={role}
                  onValueChange={(value) => {
                    if (value === "Owner" || value === "Administrator") {
                      setRole(value);
                    }
                  }}
                />
              </Field>
            </FieldGroup>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!name.trim() || !email.trim()}>
                Add user
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={removeTarget !== null}
        onOpenChange={(open) => !open && setRemoveTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Remove {removeTarget?.name}</AlertDialogTitle>
            <AlertDialogDescription>
              {removeTarget?.email} will lose console and API access to {organizationName}. Mail
              Accounts on your domains are unaffected.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleRemove}>
              Remove user
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Page body only: the navigation shell draws the page title. */
export function UsersPage(props: OrganizationPageProps) {
  return (
    <UsersBody
      key={domainsScopeKey(props.domains, `users:${props.organizationName}`)}
      {...props}
    />
  );
}
