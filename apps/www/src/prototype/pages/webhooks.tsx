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
import { Checkbox } from "@haku/ui/components/checkbox";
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
import { Status } from "@haku/ui/components/status";
import { StatusMark } from "@haku/ui/components/status-mark";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@haku/ui/components/table";
import { Text } from "@haku/ui/components/text";
import { useState } from "react";
import { toast } from "sonner";
import { domainsScopeKey, seededInt, slugifyName } from "./mock-utils";
import type { OrganizationPageProps, PageDomain } from "./types";

const AVAILABLE_EVENTS = [
  "message.received",
  "message.sent",
  "message.refused",
  "domain.verified",
  "mail_account.created",
] as const;

type WebhookEvent = (typeof AVAILABLE_EVENTS)[number];

interface WebhookDelivery {
  id: string;
  at: string;
  event: WebhookEvent;
  statusCode: number;
  latencyMs: number;
}

interface WebhookEndpoint {
  id: string;
  url: string;
  events: WebhookEvent[];
  paused: boolean;
  deliveries: WebhookDelivery[];
}

function buildInitialEndpoints(
  organizationName: string,
  domains: readonly PageDomain[],
): WebhookEndpoint[] {
  const host = domains[0]?.primaryDomain ?? `${slugifyName(organizationName)}.example`;
  const seed = organizationName.toLowerCase();

  return [
    {
      id: "wh-1",
      url: `https://hooks.${host}/haku/mail`,
      events: ["message.received", "message.sent", "message.refused"],
      paused: false,
      deliveries: [
        {
          id: "d-1",
          at: "6m ago",
          event: "message.received",
          statusCode: 200,
          latencyMs: seededInt(`${seed}:l1`, 65, 190),
        },
        {
          id: "d-2",
          at: "24m ago",
          event: "message.sent",
          statusCode: 200,
          latencyMs: seededInt(`${seed}:l2`, 70, 210),
        },
        {
          id: "d-3",
          at: "2h ago",
          event: "message.refused",
          statusCode: 502,
          latencyMs: seededInt(`${seed}:l3`, 480, 920),
        },
      ],
    },
    {
      id: "wh-2",
      url: `https://ops.${host}/webhooks/audit`,
      events: ["domain.verified", "mail_account.created"],
      paused: true,
      deliveries: [
        {
          id: "d-4",
          at: "3d ago",
          event: "mail_account.created",
          statusCode: 200,
          latencyMs: seededInt(`${seed}:l4`, 80, 160),
        },
      ],
    },
  ];
}

function WebhooksBody({ organizationName, domains }: OrganizationPageProps) {
  const [endpoints, setEndpoints] = useState<WebhookEndpoint[]>(() =>
    buildInitialEndpoints(organizationName, domains),
  );
  const [addOpen, setAddOpen] = useState(false);
  const [newUrl, setNewUrl] = useState("");
  const [selectedEvents, setSelectedEvents] = useState<WebhookEvent[]>([
    "message.received",
    "message.sent",
  ]);
  const [deleteTarget, setDeleteTarget] = useState<WebhookEndpoint | null>(null);
  const [seq, setSeq] = useState(10);

  function openAddDialog() {
    setNewUrl("");
    setSelectedEvents(["message.received", "message.sent"]);
    setAddOpen(true);
  }

  function toggleEvent(ev: WebhookEvent) {
    setSelectedEvents((prev) =>
      prev.includes(ev) ? prev.filter((item) => item !== ev) : [...prev, ev],
    );
  }

  function handleAdd(event: React.FormEvent) {
    event.preventDefault();
    const url = newUrl.trim();
    if (!url || selectedEvents.length === 0) return;
    const id = `wh-${seq}`;
    setSeq((n) => n + 1);
    setEndpoints((prev) => [
      {
        id,
        url,
        events: [...selectedEvents],
        paused: false,
        deliveries: [],
      },
      ...prev,
    ]);
    setAddOpen(false);
    toast.success("Webhook endpoint added");
  }

  function handleTogglePause(id: string) {
    setEndpoints((prev) =>
      prev.map((ep) => {
        if (ep.id !== id) return ep;
        const nextPaused = !ep.paused;
        toast.success(nextPaused ? "Webhook paused" : "Webhook resumed");
        return { ...ep, paused: nextPaused };
      }),
    );
  }

  function handleSendTest(endpoint: WebhookEndpoint) {
    const nextSeq = seq;
    setSeq((n) => n + 1);
    const eventName = endpoint.events[0] ?? "message.received";
    const latencyMs = seededInt(`${endpoint.url}:${nextSeq}`, 62, 185);
    const delivery: WebhookDelivery = {
      id: `d-${nextSeq}`,
      at: "Just now",
      event: eventName,
      statusCode: 200,
      latencyMs,
    };
    setEndpoints((prev) =>
      prev.map((ep) =>
        ep.id === endpoint.id
          ? { ...ep, deliveries: [delivery, ...ep.deliveries].slice(0, 5) }
          : ep,
      ),
    );
    toast.success(`Test delivery returned 200 (${latencyMs} ms)`);
  }

  function handleDelete() {
    if (!deleteTarget) return;
    const target = deleteTarget;
    setEndpoints((prev) => prev.filter((ep) => ep.id !== target.id));
    setDeleteTarget(null);
    toast.success("Webhook endpoint deleted");
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Text variant="muted" size="xs">
          Receive signed HTTP notifications for mail and domain activity in {organizationName}.
        </Text>
        <Button onClick={openAddDialog}>
          <Glyph name="plus" data-icon="inline-start" />
          Add endpoint
        </Button>
      </div>

      {endpoints.length === 0 ? (
        <Empty className="border border-dashed border-border p-10">
          <EmptyHeader>
            <EmptyTitle>No webhook endpoints</EmptyTitle>
            <EmptyDescription>
              Add an HTTPS endpoint to receive delivery outcomes and domain events.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={openAddDialog}>
              <Glyph name="plus" data-icon="inline-start" />
              Add endpoint
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <div className="flex flex-col gap-4">
          {endpoints.map((ep) => (
            <section
              key={ep.id}
              className="flex flex-col gap-4 border border-border bg-card p-4 lit-edge"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="flex min-w-0 flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-3">
                    <Text variant="code" className="break-all">
                      {ep.url}
                    </Text>
                    <Status state={ep.paused ? "neutral" : "success"}>
                      {ep.paused ? "Paused" : "Active"}
                    </Status>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {ep.events.map((ev) => (
                      <Badge key={ev} variant="outline">
                        {ev}
                      </Badge>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleSendTest(ep)}
                  >
                    Send a test
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => handleTogglePause(ep.id)}
                  >
                    {ep.paused ? "Resume" : "Pause"}
                  </Button>
                  <Button
                    variant="destructive"
                    size="sm"
                    onClick={() => setDeleteTarget(ep)}
                  >
                    Delete
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-2 border-t border-border pt-3">
                <Text variant="label">Recent deliveries</Text>
                {ep.deliveries.length === 0 ? (
                  <Text variant="caption">No deliveries yet.</Text>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Time</TableHead>
                        <TableHead>Event</TableHead>
                        <TableHead>Response</TableHead>
                        <TableHead className="text-right">Latency</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {ep.deliveries.map((delivery) => {
                        const ok = delivery.statusCode >= 200 && delivery.statusCode < 300;
                        return (
                          <TableRow key={delivery.id}>
                            <TableCell>
                              <Text variant="caption" numeric>
                                {delivery.at}
                              </Text>
                            </TableCell>
                            <TableCell>
                              <Text variant="code">{delivery.event}</Text>
                            </TableCell>
                            <TableCell>
                              <StatusMark state={ok ? "success" : "error"}>
                                HTTP {delivery.statusCode}
                              </StatusMark>
                            </TableCell>
                            <TableCell className="text-right">
                              <Text variant="caption" numeric>
                                {delivery.latencyMs} ms
                              </Text>
                            </TableCell>
                          </TableRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                )}
              </div>
            </section>
          ))}
        </div>
      )}

      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent>
          <form onSubmit={handleAdd} className="flex flex-col gap-4">
            <DialogHeader>
              <DialogTitle>Add webhook endpoint</DialogTitle>
              <DialogDescription>
                Haku sends signed JSON payloads over HTTPS.
              </DialogDescription>
            </DialogHeader>

            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="webhook-url">Endpoint URL</FieldLabel>
                <Input
                  id="webhook-url"
                  type="url"
                  required
                  value={newUrl}
                  onChange={(e) => setNewUrl(e.target.value)}
                  placeholder="https://example.com/webhooks/haku"
                />
              </Field>

              <Field>
                <FieldLabel>Subscribed events</FieldLabel>
                <div className="flex flex-col gap-2 pt-1">
                  {AVAILABLE_EVENTS.map((ev) => {
                    const checked = selectedEvents.includes(ev);
                    const id = `ev-${ev}`;
                    return (
                      <label key={ev} htmlFor={id} className="flex cursor-pointer items-center gap-2">
                        <Checkbox
                          id={id}
                          checked={checked}
                          onCheckedChange={() => toggleEvent(ev)}
                        />
                        <Text variant="code">{ev}</Text>
                      </label>
                    );
                  })}
                </div>
                <FieldDescription>Choose at least one event.</FieldDescription>
              </Field>
            </FieldGroup>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!newUrl.trim() || selectedEvents.length === 0}
              >
                Add endpoint
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={deleteTarget !== null}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete webhook endpoint</AlertDialogTitle>
            <AlertDialogDescription>
              Haku will stop sending notifications to{" "}
              <Text variant="code">{deleteTarget?.url}</Text>.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={handleDelete}>
              Delete endpoint
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

/** Page body only: the navigation shell draws the page title. */
export function WebhooksPage(props: OrganizationPageProps) {
  return (
    <WebhooksBody
      key={domainsScopeKey(props.domains, `webhooks:${props.organizationName}`)}
      {...props}
    />
  );
}
