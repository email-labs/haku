/** The Settings page: the Organization's, and those of the chosen Instance. */
import { BadRequestError } from "@haku/sdk/errors";
import type { Instance, Organization } from "@haku/sdk/management";
import { Button } from "@haku/ui/components/button";
import { Card, CardContent } from "@haku/ui/components/card";
import { CopyField } from "@haku/ui/components/copy-field";
import { FieldError } from "@haku/ui/components/field";
import { Text } from "@haku/ui/components/text";
import { useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { type ReactNode, type SubmitEvent, useEffect, useRef, useState } from "react";

import { DeleteInstanceDialog } from "../../../../components/delete-instance";
import { PageHeading } from "../../../../components/page-heading";
import { QueryState, RefreshState } from "../../../../components/query-state";
import { StorageLimitsForm } from "../../../../components/storage-limits-form";
import { StorageUse } from "../../../../components/storage-use";
import { TextField } from "../../../../components/text-field";
import { isOrganizationName, organizationNameMistake } from "../../../../organization-name";
import {
  domainsQuery,
  instancesQuery,
  organizationQuery,
  storageQuotaQuery,
  useRenameOrganization,
} from "../../../../queries";

export const Route = createFileRoute("/_signed-in/$organizationId/$instanceId/settings")({
  head: () => ({ meta: [{ title: "Settings | Haku console" }] }),
  component: SettingsPage,
});

function SettingsPage() {
  const { organizationId, instanceId } = Route.useParams();
  // The layout around this page has read both, and shows how that goes.
  const { data: organization } = useQuery(organizationQuery(organizationId));
  const { data: instances } = useQuery(instancesQuery(organizationId));
  const instance = instances?.find(({ id }) => id === instanceId);
  return (
    <>
      <PageHeading
        icon="settings"
        title="Settings"
        detail={<Text variant="caption">Your organization and the chosen domain.</Text>}
      />
      {organization && <OrganizationSettings key={organization.id} organization={organization} />}
      {instance && <InstanceSettings key={instance.id} instance={instance} />}
    </>
  );
}

function Section({
  title,
  detail,
  children,
}: {
  readonly title: string;
  readonly detail?: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-col gap-1">
        <Text variant="heading" level={2}>
          {title}
        </Text>
        {detail !== undefined && (
          <Text variant="muted" size="xs" className="wrap-anywhere">
            {detail}
          </Text>
        )}
      </div>
      <Card>
        <CardContent className="flex flex-col gap-6">{children}</CardContent>
      </Card>
    </section>
  );
}

function OrganizationSettings({ organization }: { readonly organization: Organization }) {
  return (
    <Section title="Organization">
      <CopyField label="Organization ID" value={organization.id} />
      <NameForm organization={organization} />
    </Section>
  );
}

/** Renames the Organization. Until its name is edited, the field shows the one it has. */
function NameForm({ organization }: { readonly organization: Organization }) {
  const [draft, setDraft] = useState<string>();
  const [malformed, setMalformed] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const rename = useRenameOrganization(organization.id);
  const { isError, isPending, error, reset, variables } = rename;
  const name = (draft ?? organization.name).trim();
  const refused = malformed || error instanceof BadRequestError;

  const confirmed = isError && organization.name === variables;
  // The answer was lost, but the Organization has the name. Forgotten, so it cannot show later.
  useEffect(() => {
    if (confirmed) {
      reset();
    }
  }, [confirmed, reset]);

  const submit = (event: SubmitEvent) => {
    event.preventDefault();
    if (isPending || name === organization.name) {
      return;
    }
    if (!isOrganizationName(name)) {
      setMalformed(true);
      input.current?.focus();
      return;
    }
    rename.mutate(name, { onSuccess: () => setDraft(undefined) });
  };
  return (
    <form noValidate className="flex flex-col gap-4" onSubmit={submit}>
      <TextField
        ref={input}
        label="Name"
        autoComplete="off"
        readOnly={isPending}
        value={draft ?? organization.name}
        error={refused ? organizationNameMistake : undefined}
        onChange={(next) => {
          setDraft(next);
          setMalformed(false);
          reset();
        }}
      />
      {isError && !refused && !confirmed && (
        <FieldError>
          Haku did not confirm the new name. Check your connection, then try again.
        </FieldError>
      )}
      <Button
        type="submit"
        className="self-start aria-disabled:opacity-50"
        focusableWhenDisabled
        disabled={isPending || name === organization.name}
      >
        {isPending ? "Saving name" : "Save name"}
      </Button>
    </form>
  );
}

function InstanceSettings({ instance }: { readonly instance: Instance }) {
  const [deleting, setDeleting] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const { name } = instance.primaryDomain;
  // Read with the page, so that the dialog opens on the Domains that it deletes.
  useQuery(domainsQuery(instance.id));
  return (
    <>
      <Section title="Domain" detail={`${name}, with every domain linked to it.`}>
        <CopyField label="API ID" value={instance.id} />
      </Section>
      <StorageSettings instance={instance} />
      <Section title="Delete">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Text size="xs" className="min-w-0 wrap-anywhere">
            Deletes {name} with its domains, its mail accounts and all of their mail.
          </Text>
          <Button ref={button} variant="destructive" onClick={() => setDeleting(true)}>
            Delete everything
          </Button>
        </div>
      </Section>
      {deleting && (
        <DeleteInstanceDialog
          instance={instance}
          finalFocus={button}
          onClose={() => setDeleting(false)}
        />
      )}
    </>
  );
}

/** What the Instance's mail takes up, and its limits. */
function StorageSettings({ instance }: { readonly instance: Instance }) {
  const storageQuota = useQuery(storageQuotaQuery(instance.id));
  return (
    <Section title="Storage">
      {storageQuota.data === undefined ? (
        <QueryState query={storageQuota} />
      ) : (
        <>
          <RefreshState queries={[storageQuota]} />
          <div className="flex flex-col gap-2">
            <Text variant="label">Used</Text>
            <StorageUse
              usageBytes={storageQuota.data.usageBytes}
              limitBytes={storageQuota.data.limitBytes}
            />
          </div>
          <StorageLimitsForm instanceId={instance.id} storageQuota={storageQuota.data} />
        </>
      )}
    </Section>
  );
}
