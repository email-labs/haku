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
import { Status } from "@haku/ui/components/status";
const events = ["message.received", "submission.accepted", "delivery.failed", "domain.verified"];
export function WebhooksPage(props: OrganizationPageProps) {
  return <Webhooks key={props.organizationName} {...props} />;
}
function Webhooks({ organizationName, domains }: OrganizationPageProps) {
  const [open, setOpen] = useState(false);
  const host = domains[0]?.primaryDomain ?? "example.com";
  const [rows, setRows] = useState(() => [
    {
      id: "https://hooks." + host + "/inbox",
      events: events.slice(0, 2),
      paused: false,
      history: ["204 · 2 min ago", "204 · 7 min ago"],
    },
    {
      id: "https://alerts." + host + "/mail",
      events: ["delivery.failed"],
      paused: false,
      history: ["503 · 18 min ago", "200 · 1 hr ago"],
    },
    {
      id: "https://api." + host + "/onboarding",
      events: ["domain.verified"],
      paused: true,
      history: ["200 · 4 days ago"],
    },
  ]);
  function update(next: (typeof rows)[number]) {
    setRows(rows.map((r) => (r.id === next.id ? next : r)));
  }
  return (
    <div className="grid min-w-0 gap-6 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Text variant="muted">Events from {organizationName}</Text>
        <Button onClick={() => setOpen(true)}>Add endpoint</Button>
      </div>
      {rows.length === 0 ? (
        <Text variant="muted">No webhooks yet.</Text>
      ) : (
        <ul className="divide-y border lit-edge">
          {rows.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-3 p-4 hover:bg-muted/30">
              <div className="w-full">
                <div className="flex flex-wrap justify-between gap-2">
                  <Text variant="title">{item.id}</Text>
                  <Status state={item.paused ? "neutral" : "success"}>
                    {item.paused ? "Paused" : "Active"}
                  </Status>
                </div>
                <Text variant="muted" size="xs">
                  {item.events.join(", ")}
                </Text>
              </div>
              <div className="grow" aria-live="polite">
                <Text variant="label">Recent deliveries</Text>
                {item.history.length === 0 && (
                  <Text variant="muted" size="xs">
                    None yet
                  </Text>
                )}
                {item.history.map((entry, i) => (
                  <Text key={i} size="xs" tone={entry.startsWith("503") ? "destructive" : "muted"}>
                    {entry}
                  </Text>
                ))}
              </div>
              <div className="flex flex-wrap gap-1">
                <Button
                  variant="outline"
                  disabled={item.paused}
                  onClick={() =>
                    update({
                      ...item,
                      history: ["204 · Test · Just now", ...item.history].slice(0, 3),
                    })
                  }
                >
                  Send a test
                </Button>
                <Button variant="outline" onClick={() => update({ ...item, paused: !item.paused })}>
                  {item.paused ? "Resume" : "Pause"}
                </Button>
                <AlertDialog>
                  <AlertDialogTrigger render={<Button variant="destructive" />}>
                    Delete
                  </AlertDialogTrigger>
                  <AlertDialogContent className="[overflow-wrap:anywhere]">
                    <AlertDialogTitle>Delete {item.id}?</AlertDialogTitle>
                    <AlertDialogDescription>
                      This endpoint will stop receiving events.
                    </AlertDialogDescription>
                    <AlertDialogFooter>
                      <AlertDialogCancel>Cancel</AlertDialogCancel>
                      <AlertDialogAction
                        onClick={() => setRows(rows.filter((r) => r.id !== item.id))}
                      >
                        Delete
                      </AlertDialogAction>
                    </AlertDialogFooter>
                  </AlertDialogContent>
                </AlertDialog>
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
              const id = String(data.get("url"));
              const selected = data.getAll("events").map(String);
              const duplicate = rows.some((r) => r.id === id);
              if (duplicate || !selected.length) {
                const field = e.currentTarget.querySelector<HTMLInputElement>(
                  duplicate ? "input[type=url]" : "input[type=checkbox]",
                )!;
                field.setCustomValidity(
                  duplicate ? "This endpoint already exists." : "Choose at least one event.",
                );
                field.reportValidity();
                return;
              }
              setRows([{ id, events: selected, paused: false, history: [] }, ...rows]);
              setOpen(false);
            }}
          >
            <DialogTitle>Add endpoint</DialogTitle>
            <label>
              <Text variant="label">Endpoint URL</Text>
              <Input
                required
                type="url"
                pattern="https://.+"
                placeholder="https://"
                name="url"
                onChange={(e) => e.target.setCustomValidity("")}
              />
            </label>
            <fieldset
              className="grid gap-2"
              onChange={(e) => e.currentTarget.querySelector("input")?.setCustomValidity("")}
            >
              <legend>
                <Text variant="label">Events</Text>
              </legend>
              {events.map((event) => (
                <label key={event}>
                  <input type="checkbox" name="events" value={event} />{" "}
                  <Text variant="title">{event}</Text>
                </label>
              ))}
            </fieldset>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Add endpoint</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
