/** The Mail accounts page, which an Instance opens on. */
import type { Domain, MailAccount } from "@haku/sdk/management";
import { Button, buttonVariants } from "@haku/ui/components/button";
import { Text } from "@haku/ui/components/text";
import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useRef, useState } from "react";

import { ChangeMailAccountLimitDialog } from "../../../../components/change-mail-account-limit";
import {
  DeleteMailAccountDialog,
  ResetPasswordDialog,
} from "../../../../components/confirm-mail-account-change";
import { CreateMailAccountDialog } from "../../../../components/create-mail-account";
import { EmptyPage } from "../../../../components/empty-page";
import {
  MailAccountTable,
  type RowAction,
  useMailAccountTable,
} from "../../../../components/mail-account-table";
import { PageHeading } from "../../../../components/page-heading";
import { PasswordDialog } from "../../../../components/password-dialog";
import { QueryState, RefreshState } from "../../../../components/query-state";
import type { NewPassword } from "../../../../mail-accounts";
import { mailHostnameOf } from "../../../../mail-hostname";
import { domainsQuery } from "../../../../queries";
import { usePageAction } from "../../../../shell/page-actions";

export const Route = createFileRoute("/_signed-in/$organizationId/$instanceId/mail-accounts")({
  head: () => ({ meta: [{ title: "Mail accounts | Haku console" }] }),
  component: function MailAccountsPage() {
    const { instanceId } = Route.useParams();
    // Another Instance starts without the dialogs of this one.
    return <MailAccounts key={instanceId} />;
  },
});

type OpenDialog =
  | { readonly kind: "create" }
  | { readonly kind: "password"; readonly title: string; readonly newPassword: NewPassword }
  | { readonly kind: RowAction; readonly mailAccount: MailAccount };

/** The chosen Instance's Mail Accounts, with creating them and changing each. */
function MailAccounts() {
  const { instanceId } = Route.useParams();
  const domains = useQuery(domainsQuery(instanceId));
  const table = useMailAccountTable(instanceId);
  const [dialog, setDialog] = useState<OpenDialog>();
  const content = useRef<HTMLDivElement>(null);
  const rowMenu = useRef<HTMLElement>(null);
  const close = () => setDialog(undefined);
  // Without a row to go back to, the first control of the page: the button that creates one. It moves
  // between the header and the empty page, so it is only looked up once the dialog has closed.
  const finalFocus = () => (rowMenu.current?.isConnected ? rowMenu.current : content.current);

  const admitted = domains.data?.filter(({ status }) => status === "admitted") ?? [];
  const initialDomain = admitted.find(({ isPrimary }) => isPrimary) ?? admitted[0];
  const openForm = () => {
    rowMenu.current = null;
    setDialog({ kind: "create" });
  };
  const createButton = initialDomain && <Button onClick={openForm}>Create mail account</Button>;
  usePageAction("Create mail account", {
    start: initialDomain && openForm,
    loading: domains.fetchStatus === "fetching",
  });
  const showPassword = (title: string, newPassword: NewPassword) =>
    setDialog({ kind: "password", title, newPassword });
  return (
    <div ref={content} className="contents">
      <PageHeading
        icon="mail"
        title="Mail accounts"
        detail={<Text variant="caption">Each with the storage it uses.</Text>}
        actions={table.isShown ? createButton : undefined}
      />
      {domains.data !== undefined && (
        <RefreshState queries={table.page.data === undefined ? [domains] : [domains, table.page]} />
      )}
      {domains.data === undefined ? (
        <QueryState query={domains} />
      ) : table.isShown ? (
        <MailAccountTable
          table={table}
          onAction={(kind, mailAccount, menu) => {
            rowMenu.current = menu;
            setDialog({ kind, mailAccount });
          }}
        />
      ) : table.page.data === undefined ? (
        <QueryState query={table.page} />
      ) : createButton ? (
        <EmptyPage
          title="No mail accounts yet"
          description="Each one is an address that receives and sends mail in any mail app."
          action={createButton}
        />
      ) : (
        <VerifyFirst domains={domains.data} />
      )}
      {dialog?.kind === "create" && initialDomain && (
        <CreateMailAccountDialog
          instanceId={instanceId}
          domains={admitted}
          initialDomain={initialDomain}
          finalFocus={finalFocus}
          onCancel={close}
          onCreated={(newPassword, created) => {
            table.keepInSight(created);
            showPassword("Mail account created", newPassword);
          }}
        />
      )}
      {dialog?.kind === "limit" && (
        <ChangeMailAccountLimitDialog
          opened={dialog.mailAccount}
          listed={[...table.apart, ...table.mailAccounts].find(
            ({ id }) => id === dialog.mailAccount.id,
          )}
          finalFocus={finalFocus}
          onClose={close}
        />
      )}
      {dialog?.kind === "reset" && (
        <ResetPasswordDialog
          mailAccount={dialog.mailAccount}
          finalFocus={finalFocus}
          onClose={close}
          onReset={(password) => {
            const { address } = dialog.mailAccount;
            const domain = domains.data?.find(({ name }) => address.endsWith(`@${name}`));
            const hostname = domain && mailHostnameOf(domain);
            showPassword("Password reset", { address, password, hostname });
          }}
        />
      )}
      {dialog?.kind === "delete" && (
        <DeleteMailAccountDialog
          mailAccount={dialog.mailAccount}
          finalFocus={finalFocus}
          onClose={close}
          onDeleted={() => {
            // Its row goes too, now or in a moment.
            rowMenu.current = null;
            close();
          }}
        />
      )}
      {dialog?.kind === "password" && (
        <PasswordDialog
          title={dialog.title}
          newPassword={dialog.newPassword}
          finalFocus={finalFocus}
          onDone={close}
        />
      )}
    </div>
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
