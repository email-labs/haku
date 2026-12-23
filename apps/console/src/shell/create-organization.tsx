/** Creating an Organization, which the menu at the foot of the sidebar starts. */
import { BadRequestError, ForbiddenError, ServerError, UnavailableError } from "@haku/sdk/errors";
import type { Organization } from "@haku/sdk/management";
import { Alert, AlertDescription, AlertTitle } from "@haku/ui/components/alert";
import { Button } from "@haku/ui/components/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@haku/ui/components/dialog";
import { StatusMark } from "@haku/ui/components/status-mark";
import { useMutation } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import {
  type ReactNode,
  type SubmitEvent,
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";

import { TextField } from "../components/text-field";
import { isOrganizationName, organizationNameMistake } from "../organization-name";
import { useCreateOrganization } from "../queries";

const CreateOrganizationContext = createContext<{ readonly open: () => void } | undefined>(
  undefined,
);

/** The dialog that creates an Organization, inside a `CreateOrganizationProvider`. */
export function useCreateOrganizationDialog() {
  const dialog = useContext(CreateOrganizationContext);
  if (dialog === undefined) {
    throw new Error("Creating an Organization needs a CreateOrganizationProvider around it");
  }
  return dialog;
}

/**
 * Holds the dialog that creates an Organization, for everything in `children`. It stays while they
 * change from one Organization to another, as they do when it leads to the new one.
 */
export function CreateOrganizationProvider({ children }: { readonly children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <CreateOrganizationContext value={{ open: () => setOpen(true) }}>
      {children}
      <CreateOrganizationDialog open={isOpen} onOpenChange={setOpen} />
    </CreateOrganizationContext>
  );
}

/**
 * Asks for a name and leads to the new Organization. It can be closed at any time: one that is
 * still being created then only joins the menu, and a failure is there when it opens again.
 */
function CreateOrganizationDialog({
  open,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}) {
  const [name, setName] = useState("");
  const [malformed, setMalformed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Beside the state, which a second submit in the same moment would not see yet.
  const running = useRef(false);
  const isOpen = useRef(open);
  useEffect(() => {
    isOpen.current = open;
  }, [open]);
  const navigate = useNavigate();
  const create = useCreateOrganization();
  const opening = useMutation({
    mutationFn: ({ id }: Organization) =>
      navigate({ to: "/$organizationId", params: { organizationId: id } }),
    onSuccess: () => changeOpen(false),
    onSettled: () => {
      running.current = false;
    },
  });

  const created = create.data;
  const busy = create.isPending || opening.isPending;
  const refused = create.error instanceof BadRequestError;

  const change = (next: string) => {
    setName(next);
    setMalformed(false);
    create.reset();
    opening.reset();
  };
  const changeOpen = (next: boolean) => {
    onOpenChange(next);
    if (!next && !create.isPending) {
      change("");
    }
  };
  const show = (organization: Organization) => {
    running.current = true;
    opening.mutate(organization);
  };
  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (running.current) {
      return;
    }
    if (created) {
      show(created);
      return;
    }
    input.current?.focus();
    const typed = name.trim();
    if (!isOrganizationName(typed)) {
      setMalformed(true);
      return;
    }
    running.current = true;
    create.mutate(typed, {
      onSuccess: (organization) => {
        if (isOpen.current) {
          show(organization);
        } else {
          running.current = false;
          change("");
        }
      },
      onError: () => {
        running.current = false;
      },
    });
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent showCloseButton={false} initialFocus={input} className="sm:max-w-md">
        <form noValidate className="flex min-w-0 flex-col gap-6" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>Create organization</DialogTitle>
            <DialogDescription>
              It keeps its domains and mail accounts apart from those of your other organizations.
            </DialogDescription>
          </DialogHeader>
          <TextField
            ref={input}
            label="Organization name"
            autoComplete="organization"
            readOnly={busy || created !== undefined}
            value={name}
            error={malformed || refused ? organizationNameMistake : undefined}
            onChange={change}
          />
          <output className="empty:hidden">
            {busy && (
              <StatusMark state="loading">
                <span className="min-w-0 wrap-anywhere">Creating {name.trim()}</span>
              </StatusMark>
            )}
          </output>
          {!busy && created && <Created name={created.name} />}
          {create.error !== null && !refused && (
            <NotCreated name={name.trim()} error={create.error} />
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => changeOpen(false)}>
              {busy || created ? "Close" : "Cancel"}
            </Button>
            <Button type="submit" disabled={busy}>
              {created && !busy ? "Open it" : "Create organization"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** Says that the Organization exists, when the dialog did not lead to it by itself. */
function Created({ name }: { readonly name: string }) {
  return (
    <Alert>
      <AlertTitle className="wrap-anywhere">{name} was created</AlertTitle>
      <AlertDescription>
        Open it here, or later from the menu at the foot of the sidebar.
      </AlertDescription>
    </Alert>
  );
}

/**
 * Says that the Organization was refused, or that nobody knows whether it exists. It never names
 * one from the list as the new one, because several can have the same name.
 */
function NotCreated({ name, error }: { readonly name: string; readonly error: Error }) {
  if (error instanceof ForbiddenError) {
    return (
      <Alert variant="destructive">
        <AlertTitle>You cannot create organizations</AlertTitle>
        <AlertDescription>
          On this server only the Administrator can. Ask them to create one for you.
        </AlertDescription>
      </Alert>
    );
  }
  if (error instanceof UnavailableError || error instanceof ServerError) {
    return (
      <Alert variant="warning">
        <AlertTitle className="wrap-anywhere">
          Haku did not confirm that {name} was created
        </AlertTitle>
        <AlertDescription>
          It may exist already. Check your connection, then look for it in the menu at the foot of
          the sidebar before you try again.
        </AlertDescription>
      </Alert>
    );
  }
  return (
    <Alert variant="destructive">
      <AlertTitle className="wrap-anywhere">{name} was not created</AlertTitle>
      <AlertDescription>Haku refused the request. Try again.</AlertDescription>
    </Alert>
  );
}
