// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import { useState } from "react";
import { Button } from "@haku/ui/components/button";
import { Text } from "@haku/ui/components/text";
import { Input } from "@haku/ui/components/input";
import { Dialog, DialogContent, DialogTitle, DialogFooter } from "@haku/ui/components/dialog";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogTrigger,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogFooter,
} from "@haku/ui/components/alert-dialog";
import type { OrganizationPageProps } from "./types";
const owners: Record<string, string[]> = {
  "Northwind Labs": ["Ada Chen", "ada@northwind.io"],
  "Acme Corp": ["Sam Rivera", "founder@acme.com"],
  "Harbor Agency": ["Marta Costa", "marta@harbor.agency"],
  "Wayfinder Co": ["Eli Park", "ops@wayfinder.example"],
};
export function UsersPage(props: OrganizationPageProps) {
  return <Users key={props.organizationName} {...props} />;
}
function Users({ organizationName, domains }: OrganizationPageProps) {
  const [open, setOpen] = useState(false);
  const host = domains[0]?.primaryDomain ?? "example.com";
  const [rows, setRows] = useState(() => {
    const [name, id] = owners[organizationName] ?? ["Alex Gray", "alex@" + host];
    return [
      ...(id === "ada@northwind.io" ? [] : [{ name, id, role: "Owner", last: "8 min ago" }]),
      { name: "Noor Patel", id: "noor@" + host, role: "Owner", last: "Yesterday" },
      { name: "Leo Kim", id: "leo@" + host, role: "Owner", last: "3 days ago" },
      { name: "Ada Chen", id: "ada@northwind.io", role: "Administrator", last: "1 hr ago" },
    ];
  });
  return (
    <div className="grid min-w-0 gap-6 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Text variant="muted">
          Console access to {organizationName} is separate from mail accounts.
        </Text>
        <Button onClick={() => setOpen(true)}>Add user</Button>
      </div>
      {rows.length === 0 ? (
        <Text variant="muted">No users yet.</Text>
      ) : (
        <ul className="divide-y border lit-edge">
          {rows.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-3 p-4 hover:bg-muted/30">
              <div className="w-56 grow">
                <Text variant="title">{item.name}</Text>
                <Text variant="muted" size="xs">
                  {item.id}
                </Text>
              </div>
              <Text size="xs" className="w-32">
                {item.role}
              </Text>
              <Text variant="muted" size="xs" className="w-56">
                Last sign-in · {item.last}
              </Text>
              <div className="w-24">
                {item.role === "Owner" && (
                  <AlertDialog>
                    <AlertDialogTrigger render={<Button variant="destructive" />}>
                      Remove
                    </AlertDialogTrigger>
                    <AlertDialogContent className="[overflow-wrap:anywhere]">
                      <AlertDialogTitle>Remove {item.name}?</AlertDialogTitle>
                      <AlertDialogDescription>
                        They will lose console access to {organizationName}.
                      </AlertDialogDescription>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          onClick={() => setRows(rows.filter((r) => r.id !== item.id))}
                        >
                          Remove
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
        }}
      >
        <DialogContent>
          <form
            className="grid min-w-0 gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const id = String(data.get("email")).toLowerCase();
              if (rows.some((r) => r.id === id)) {
                const input = e.currentTarget.querySelector<HTMLInputElement>("input[type=email]")!;
                input.setCustomValidity("This user already has access.");
                input.reportValidity();
                return;
              }
              setRows([
                { id, name: String(data.get("name")).trim(), role: "Owner", last: "Never" },
                ...rows,
              ]);
              setOpen(false);
            }}
          >
            <DialogTitle>Add user</DialogTitle>
            <Text variant="muted">Add an owner to {organizationName}.</Text>
            <label>
              <Text variant="label">Name</Text>
              <Input required name="name" pattern=".*\S.*" />
            </label>
            <label>
              <Text variant="label">Email</Text>
              <Input
                required
                name="email"
                type="email"
                onChange={(e) => e.target.setCustomValidity("")}
              />
            </label>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Add user</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
