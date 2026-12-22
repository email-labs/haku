// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import { useState, useRef } from "react";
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
import { CopyField } from "@haku/ui/components/copy-field";
import { seededHex } from "./mock-utils";
export function ApiKeysPage(props: OrganizationPageProps) {
  return <ApiKeys key={props.organizationName} {...props} />;
}
function ApiKeys({ organizationName }: OrganizationPageProps) {
  const [open, setOpen] = useState(false);

  const sequence = useRef(0);
  const [minimum, setMinimum] = useState("");
  const [secret, setSecret] = useState("");
  const [rows, setRows] = useState(() =>
    [
      ["Provisioning", "full", "12 Mar 2026", "2 min ago", ""],
      ["Usage reports", "read", "19 Apr 2026", "34 min ago", ""],
      ["Domain monitor", "read", "03 Jun 2026", "1 hr ago", ""],
      ["Release pipeline", "full", "24 Sep 2026", "Yesterday", "2027-03-01"],
      ["Audit export", "read", "10 Nov 2026", "6 days ago", "2027-01-31"],
    ].map(([name, access, created, used, expiry]) => ({
      name,
      access,
      created,
      used,
      expiry,
      id: "hk_" + seededHex(organizationName + name, 8),
    })),
  );
  return (
    <div className="grid min-w-0 gap-6 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Text variant="muted">Management API access to {organizationName} only.</Text>
        <Button
          onClick={() => {
            const tomorrow = new Date();
            tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
            setMinimum(tomorrow.toISOString().slice(0, 10));
            setOpen(true);
          }}
        >
          Create API key
        </Button>
      </div>
      {rows.length === 0 ? (
        <Text variant="muted">No API keys yet.</Text>
      ) : (
        <ul className="divide-y border lit-edge">
          {rows.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-3 p-4 hover:bg-muted/30">
              <div className="w-44 grow">
                <Text variant="title">{item.name}</Text>
                <Text variant="muted" size="xs">
                  {item.id}… · {item.access}
                </Text>
              </div>
              <div className="w-44 grow">
                <Text size="xs">Created {item.created}</Text>
                <Text variant="muted" size="xs">
                  {item.expiry ? "Expires " + item.expiry : "No expiry"}
                </Text>
              </div>
              <Text className="w-44 grow" size="xs">
                Last used {item.used}
              </Text>
              <AlertDialog>
                <AlertDialogTrigger render={<Button variant="destructive" />}>
                  Revoke
                </AlertDialogTrigger>
                <AlertDialogContent className="[overflow-wrap:anywhere]">
                  <AlertDialogTitle>Revoke {item.name}?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Applications using this key will lose access immediately.
                  </AlertDialogDescription>
                  <AlertDialogFooter>
                    <AlertDialogCancel>Cancel</AlertDialogCancel>
                    <AlertDialogAction
                      onClick={() => setRows(rows.filter((r) => r.id !== item.id))}
                    >
                      Revoke
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={open}
        onOpenChange={(value) => {
          setOpen(value);
          if (!value) setSecret("");
        }}
      >
        <DialogContent>
          {secret ? (
            <>
              <DialogTitle>Copy your API key</DialogTitle>
              <Text variant="muted">You won’t see this key again.</Text>
              <CopyField label="API key" value={secret} />
              <DialogFooter>
                <Button
                  onClick={() => {
                    setOpen(false);
                    setSecret("");
                  }}
                >
                  Done
                </Button>
              </DialogFooter>
            </>
          ) : (
            <form
              className="grid min-w-0 gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                const token =
                  "hk_" + seededHex(organizationName + "-mock-" + sequence.current++, 32);
                setSecret(token);
                setRows([
                  {
                    id: token.slice(0, 11),
                    name: String(data.get("name")).trim(),
                    access: String(data.get("access")),
                    expiry: String(data.get("expiry")),
                    created: "Today",
                    used: "Never",
                  },
                  ...rows,
                ]);
              }}
            >
              <DialogTitle>Create API key</DialogTitle>
              <label>
                <Text variant="label">Name</Text>
                <Input name="name" required pattern=".*\S.*" />
              </label>
              <fieldset className="flex gap-4">
                <legend>
                  <Text variant="label">Access</Text>
                </legend>
                {["read", "full"].map((a) => (
                  <label key={a}>
                    <input type="radio" name="access" value={a} defaultChecked={a === "read"} />{" "}
                    <Text variant="title">{a}</Text>
                  </label>
                ))}
              </fieldset>
              <label>
                <Text variant="label">Expiry (optional)</Text>
                <Input name="expiry" type="date" min={minimum} />
              </label>
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit">Create API key</Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
