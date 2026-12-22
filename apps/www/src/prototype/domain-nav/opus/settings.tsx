// PROTOTYPE (#273): the Settings page, for all domains, one of them, or an Organization's only one. Throwaway; never merge to main.
import { Button } from "@haku/ui/components/button";
import { CopyField } from "@haku/ui/components/copy-field";
import { Glyph } from "@haku/ui/components/glyph";
import { Input } from "@haku/ui/components/input";
import { LedgerCell, LedgerHeader, LedgerRow } from "@haku/ui/components/ledger";
import { Switch } from "@haku/ui/components/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@haku/ui/components/tabs";
import { Text } from "@haku/ui/components/text";
import { cn } from "@haku/ui/lib/utils";
import { useState } from "react";
import { toast } from "sonner";

import { FlushLedger, NARROW_ONLY, rowAction, WIDE_ONLY } from "./flush-ledger";
import type { ConsoleCtx, DomainGroupData } from "./nav";
import { PageHeading, Scope } from "./page-heading";
import { formatQuota, formatUsage, parseLimit, toGigabytes } from "./pages/mock-utils";
import {
  GigabytesInput,
  Section,
  SettingsCard,
  SettingsForm,
  SettingsRow,
  useSettingsRow,
} from "./settings-layout";

const LIST = new Intl.ListFormat("en-GB", { type: "conjunction" });

const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

function NameInput({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return (
    <Input
      {...useSettingsRow()}
      value={value}
      autoComplete="off"
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function SelfDeleteSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return <Switch {...useSettingsRow()} checked={checked} onCheckedChange={onChange} />;
}

function OrganizationSection({ ctx }: { ctx: ConsoleCtx }) {
  const { org } = ctx;
  const [name, setName] = useState(org.name);
  const trimmed = name.trim();
  return (
    <Section title="Organization">
      <SettingsForm
        changed={trimmed !== "" && trimmed !== org.name}
        onSave={() => {
          ctx.updateOrgSettings({ name: trimmed });
          setName(trimmed);
        }}
      >
        <SettingsRow
          wide
          labelled={false}
          label="Organization ID"
          help="For the management API and the CLI."
        >
          <CopyField aria-label="Organization ID" value={org.id} />
        </SettingsRow>
        <SettingsRow wide label="Name">
          <NameInput value={name} onChange={setName} />
        </SettingsRow>
      </SettingsForm>
    </Section>
  );
}

/** Every domain's settings side by side, each row leading to its own. */
function DomainsSection({ ctx }: { ctx: ConsoleCtx }) {
  return (
    <Section title="Domains">
      <FlushLedger columns="1fr 9rem 9rem 7rem 1rem" narrowColumns="1fr 1rem">
        <LedgerHeader>
          {["Domain", "Storage quota", "Per mail account", "Self-deletion"].map((heading) => (
            <Text key={heading} render={<span />} size="xs" tone="muted">
              {heading}
            </Text>
          ))}
          <span />
        </LedgerHeader>
        {ctx.org.groups.map((group) => {
          return (
            <LedgerRow
              key={group.id}
              aria-label={`Settings for ${group.primaryDomain}`}
              {...rowAction(() => ctx.goDomainSettings(group.primaryDomain))}
            >
              <LedgerCell>
                <Text tone="foreground" render={<span />}>
                  {group.primaryDomain}
                </Text>
                <Text
                  variant="caption"
                  numeric
                  render={<div />}
                  className={cn("whitespace-normal", NARROW_ONLY)}
                >
                  {formatUsage(group.usedGb * 1024, group.quotaGb * 1024)} ·{" "}
                  {formatQuota(group.defaultAccountQuotaMb)} per mail account · Self-deletion{" "}
                  {group.allowSelfDelete ? "on" : "off"}
                </Text>
              </LedgerCell>
              <Text render={<LedgerCell className={WIDE_ONLY} />} size="xs" tone="muted" numeric>
                {formatUsage(group.usedGb * 1024, group.quotaGb * 1024)}
              </Text>
              <Text render={<LedgerCell className={WIDE_ONLY} />} size="xs" tone="muted" numeric>
                {formatQuota(group.defaultAccountQuotaMb)}
              </Text>
              <Text render={<LedgerCell className={WIDE_ONLY} />} size="xs" tone="muted">
                {group.allowSelfDelete ? "On" : "Off"}
              </Text>
              <Text render={<span className="inline-flex justify-end" />} size="sm" tone="muted">
                <Glyph name="caret-right" />
              </Text>
            </LedgerRow>
          );
        })}
      </FlushLedger>
    </Section>
  );
}

function DomainSections({ ctx, group }: { ctx: ConsoleCtx; group: DomainGroupData }) {
  const saved = {
    quota: toGigabytes(group.quotaGb * 1024),
    accountQuota: toGigabytes(group.defaultAccountQuotaMb),
    selfDelete: group.allowSelfDelete,
  };
  const [draft, setDraft] = useState(saved);
  const change = (patch: Partial<typeof saved>) => setDraft((now) => ({ ...now, ...patch }));
  const names = LIST.format(group.domains.map((domain) => domain.name));

  const save = () => {
    const quotaMb = parseLimit(draft.quota);
    const accountMb = parseLimit(draft.accountQuota);
    if (quotaMb === null || accountMb === null) {
      toast.error("Enter each storage quota as 0.1 GB or more, or leave it blank for no limit.");
      return;
    }
    const quotaGb = group.billingManaged ? group.quotaGb : quotaMb / 1024;
    ctx.updateGroupSettings(group.id, {
      quotaGb: Number(quotaGb.toFixed(2)),
      defaultAccountQuotaMb: accountMb,
      allowSelfDelete: draft.selfDelete,
    });
    setDraft({
      quota: toGigabytes(quotaGb * 1024),
      accountQuota: toGigabytes(accountMb),
      selfDelete: draft.selfDelete,
    });
  };

  return (
    <>
      <Section title="Domain" hint={`Applies to ${names}.`}>
        <SettingsForm
          changed={
            draft.quota !== saved.quota ||
            draft.accountQuota !== saved.accountQuota ||
            draft.selfDelete !== saved.selfDelete
          }
          onSave={save}
        >
          <SettingsRow
            wide
            labelled={false}
            label="API ID"
            help={
              group.domains.length > 1
                ? "For the management API and the CLI. All of these domains share it."
                : "For the management API and the CLI."
            }
          >
            <CopyField aria-label="API ID" value={group.id} />
          </SettingsRow>
          {group.billingManaged ? (
            <SettingsRow
              labelled={false}
              label="Storage quota"
              help={`${group.usedGb} GB used. Managed by your billing plan.`}
            >
              <Text size="xs" tone="foreground" numeric render={<span />}>
                {formatQuota(group.quotaGb * 1024)}
              </Text>
            </SettingsRow>
          ) : (
            <SettingsRow
              wide
              label="Storage quota"
              help={`${group.usedGb} GB used. Blank means unlimited.`}
            >
              <GigabytesInput
                value={draft.quota}
                onChange={(event) => change({ quota: event.target.value })}
              />
            </SettingsRow>
          )}
          <SettingsRow
            wide
            label="Default per mail account"
            help="For mail accounts without a storage quota of their own. Blank means unlimited."
          >
            <GigabytesInput
              value={draft.accountQuota}
              onChange={(event) => change({ accountQuota: event.target.value })}
            />
          </SettingsRow>
          <SettingsRow
            label="Self-deletion"
            help="People can delete their own mail account, with its mail."
          >
            <SelfDeleteSwitch
              checked={draft.selfDelete}
              onChange={(selfDelete) => change({ selfDelete })}
            />
          </SettingsRow>
        </SettingsForm>
      </Section>

      <Section title="Danger zone">
        <SettingsCard destructive>
          <SettingsRow
            labelled={false}
            label={`Delete ${group.primaryDomain}`}
            help={`Deletes ${count(group.domains.length, "domain")}, ${count(group.accounts.length, "mail account")} and all stored mail.`}
          >
            <Button variant="destructive" onClick={() => ctx.openDeleteGroup(group.id)}>
              Delete
            </Button>
          </SettingsRow>
        </SettingsCard>
      </Section>
    </>
  );
}

export function SettingsScreen({ ctx }: { ctx: ConsoleCtx }) {
  const { chosen, org, screen } = ctx;
  const several = org.groups.length > 1;
  const shown = chosen && !screen.organization ? "domain" : "organization";
  const organization = (
    <>
      <OrganizationSection key={org.id} ctx={ctx} />
      {several && <DomainsSection ctx={ctx} />}
    </>
  );
  const domain = chosen && <DomainSections key={chosen.id} ctx={ctx} group={chosen} />;

  return (
    <div className="flex flex-col gap-8">
      <PageHeading
        page="settings"
        title="Settings"
        scope={
          <Scope>{several && chosen && shown === "domain" ? chosen.primaryDomain : org.name}</Scope>
        }
      />
      {several && chosen ? (
        <Tabs
          value={shown}
          onValueChange={(value) => ctx.goSettings({ organization: value === "organization" })}
          className="gap-8"
        >
          <TabsList className="max-w-full">
            <TabsTrigger value="domain" className="min-w-0 flex-auto">
              <span className="truncate">{chosen.primaryDomain}</span>
            </TabsTrigger>
            <TabsTrigger value="organization" className="flex-none">
              Organization
            </TabsTrigger>
          </TabsList>
          <TabsContent value="domain" className="flex flex-col gap-8">
            {domain}
          </TabsContent>
          <TabsContent value="organization" className="flex flex-col gap-8">
            {organization}
          </TabsContent>
        </Tabs>
      ) : (
        <>
          {organization}
          {domain}
        </>
      )}
    </div>
  );
}
