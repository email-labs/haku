/** The Mail accounts page, which an Instance opens on. */
import type { Domain, MailAccount } from "@haku/sdk/management";
import { Button, buttonVariants } from "@haku/ui/components/button";
import { Ledger, LedgerCell, LedgerHeader, LedgerRow } from "@haku/ui/components/ledger";
import { ProgressBar } from "@haku/ui/components/progress-bar";
import { Text } from "@haku/ui/components/text";
import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { type RefObject, useRef, useState } from "react";

import { CreateMailAccountDialog } from "../../../../components/create-mail-account";
import { EmptyPage } from "../../../../components/empty-page";
import { PageHeading } from "../../../../components/page-heading";
import { type NewPassword, PasswordDialog } from "../../../../components/password-dialog";
import { QueryState, RefreshState } from "../../../../components/query-state";
import { gigabytesText, shareOf } from "../../../../gigabytes";
import { domainsQuery, mailAccountsQuery } from "../../../../queries";

export const Route = createFileRoute("/_signed-in/$organizationId/$instanceId/mail-accounts")({
  head: () => ({ meta: [{ title: "Mail accounts | Haku console" }] }),
  component: function MailAccountsPage() {
    const { instanceId } = Route.useParams();
    // Another Instance starts without the dialogs of this one.
    return <MailAccounts key={instanceId} />;
  },
});

/** Whether the form is open, or the password of the Mail Account it created. */
type OpenDialog = "form" | NewPassword | undefined;

/** The chosen Instance's Mail Accounts, and creating one. */
function MailAccounts() {
  const { instanceId } = Route.useParams();
  const domains = useQuery(domainsQuery(instanceId));
  const mailAccounts = useQuery(mailAccountsQuery(instanceId));
  const [dialog, setDialog] = useState<OpenDialog>();
  // The button moves to the header once there is a Mail Account, and has the focus there too.
  const opener = useRef<HTMLButtonElement>(null);
  const close = () => setDialog(undefined);

  const admitted = domains.data?.filter(({ status }) => status === "admitted") ?? [];
  const initialDomain = admitted.find(({ isPrimary }) => isPrimary) ?? admitted[0];
  const createButton = initialDomain && (
    <CreateButton ref={opener} onClick={() => setDialog("form")} />
  );
  const missing = domains.data === undefined ? domains : mailAccounts;
  return (
    <>
      <PageHeading
        icon="mail"
        title="Mail accounts"
        detail={<Text variant="caption">Each with the storage it uses.</Text>}
        actions={mailAccounts.data?.length ? createButton : undefined}
      />
      {domains.data !== undefined && mailAccounts.data !== undefined && (
        <RefreshState queries={[domains, mailAccounts]} />
      )}
      {domains.data === undefined || mailAccounts.data === undefined ? (
        <QueryState query={missing} />
      ) : mailAccounts.data.length > 0 ? (
        <MailAccountList mailAccounts={mailAccounts.data} />
      ) : createButton ? (
        <EmptyPage
          title="No mail accounts yet"
          description="Each one is an address that receives and sends mail in any mail app."
          action={createButton}
        />
      ) : (
        <VerifyFirst domains={domains.data} />
      )}
      {dialog === "form" && initialDomain && (
        <CreateMailAccountDialog
          instanceId={instanceId}
          domains={admitted}
          initialDomain={initialDomain}
          finalFocus={opener}
          onCancel={close}
          onCreated={setDialog}
        />
      )}
      {typeof dialog === "object" && (
        <PasswordDialog
          title="Mail account created"
          created={dialog}
          finalFocus={opener}
          onDone={close}
        />
      )}
    </>
  );
}

function CreateButton({
  ref,
  onClick,
}: {
  readonly ref: RefObject<HTMLButtonElement | null>;
  readonly onClick: () => void;
}) {
  return (
    <Button ref={ref} onClick={onClick}>
      Create mail account
    </Button>
  );
}

/** Leads to the records of a Domain, because a Mail Account needs a verified one. */
function VerifyFirst({ domains }: { readonly domains: readonly Domain[] }) {
  const { organizationId, instanceId } = Route.useParams();
  const domain = domains.find(({ isPrimary }) => isPrimary);
  return (
    domain && (
      <EmptyPage
        title="Verify your domain first"
        description={`Publish the records of ${domain.name}. Once it is verified, you can create mail accounts on it.`}
        action={
          <Link
            to="/$organizationId/$instanceId/domains/$domainId"
            params={{ organizationId, instanceId, domainId: domain.id }}
            className={buttonVariants()}
          >
            Show the records
          </Link>
        }
      />
    )
  );
}

function MailAccountList({ mailAccounts }: { readonly mailAccounts: readonly MailAccount[] }) {
  return (
    <Ledger aria-label="Mail accounts" columns="1fr 14rem" narrowColumns="1fr">
      <LedgerHeader>
        <span>Address</span>
        <span>Storage</span>
      </LedgerHeader>
      {mailAccounts.map(({ id, address, storageQuota }) => (
        <LedgerRow key={id}>
          <LedgerCell className="whitespace-normal">
            <Text tone="foreground" size="sm" className="wrap-anywhere">
              {address}
            </Text>
            <div className="ledger-narrow-only">
              <div className="pt-1">
                <StorageUse storageQuota={storageQuota} />
              </div>
            </div>
          </LedgerCell>
          <LedgerCell className="ledger-wide-only">
            <StorageUse storageQuota={storageQuota} />
          </LedgerCell>
        </LedgerRow>
      ))}
    </Ledger>
  );
}

/** How full a Mail Account may be before its bar warns. */
const nearlyFull = 0.9;

/** The storage that a Mail Account uses against its limit. */
function StorageUse({ storageQuota }: Pick<MailAccount, "storageQuota">) {
  const { usageBytes, effectiveLimitBytes: limit } = storageQuota;
  const used = gigabytesText(usageBytes);
  if (limit === null) {
    return (
      <Text variant="caption" numeric>
        {used}, no limit
      </Text>
    );
  }
  const share = shareOf(usageBytes, limit);
  return (
    <div className="flex flex-col gap-1">
      <Text variant="caption" numeric>
        {used} of {gigabytesText(limit)}
      </Text>
      {/* The line above says the same. */}
      <ProgressBar
        aria-hidden
        label="Storage"
        hideLabel
        value={share * 100}
        color={share >= nearlyFull ? "var(--warning)" : "ink"}
      />
    </div>
  );
}
