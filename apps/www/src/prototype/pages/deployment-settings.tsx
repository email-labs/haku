// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import { Button } from "@haku/ui/components/button";
import { Checkbox } from "@haku/ui/components/checkbox";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@haku/ui/components/field";
import { Input } from "@haku/ui/components/input";
import { Status } from "@haku/ui/components/status";
import { Switch } from "@haku/ui/components/switch";
import { Text } from "@haku/ui/components/text";
import { useState } from "react";
import { toast } from "sonner";

interface RegistrySettings {
  allowOrganizationCreation: boolean;
  defaultDomainQuotaGb: string;
  defaultDomainQuotaUnlimited: boolean;
  defaultAccountQuotaGb: string;
  defaultAccountQuotaUnlimited: boolean;
}

const INITIAL_SETTINGS: RegistrySettings = {
  allowOrganizationCreation: true,
  defaultDomainQuotaGb: "25",
  defaultDomainQuotaUnlimited: false,
  defaultAccountQuotaGb: "5",
  defaultAccountQuotaUnlimited: false,
};

/** Page body only: the navigation shell draws the page title. */
export function DeploymentSettingsPage() {
  const [saved, setSaved] = useState<RegistrySettings>(INITIAL_SETTINGS);
  const [draft, setDraft] = useState<RegistrySettings>(INITIAL_SETTINGS);

  const isDirty =
    draft.allowOrganizationCreation !== saved.allowOrganizationCreation ||
    draft.defaultDomainQuotaGb !== saved.defaultDomainQuotaGb ||
    draft.defaultDomainQuotaUnlimited !== saved.defaultDomainQuotaUnlimited ||
    draft.defaultAccountQuotaGb !== saved.defaultAccountQuotaGb ||
    draft.defaultAccountQuotaUnlimited !== saved.defaultAccountQuotaUnlimited;

  function handleSave(event: React.FormEvent) {
    event.preventDefault();
    setSaved(draft);
    toast.success("Deployment settings saved");
  }

  function handleReset() {
    setDraft(saved);
  }

  return (
    <div className="flex flex-col gap-8">
      <section className="flex flex-col gap-4 border border-border bg-card p-4 lit-edge">
        <div className="flex flex-col gap-1">
          <Text variant="heading" level={2}>
            Environment features
          </Text>
          <Text variant="muted" size="xs">
            Read from environment variables at startup. Changes take effect after restarting the{" "}
            <Text variant="code">api</Text> service.
          </Text>
        </div>

        <div className="divide-y divide-border border-t border-border">
          <div className="flex flex-wrap items-start justify-between gap-3 py-4">
            <div className="flex flex-col gap-1">
              <Text variant="title">Transactional Email</Text>
              <Text variant="muted" size="xs">
                Sends Sign-in Links and Mail Account Setup Links from{" "}
                <Text variant="code">Haku &lt;noreply@mail.haku.example&gt;</Text>.
              </Text>
              <Text variant="caption">
                Configured via <Text variant="code">HAKU_SMTP_URL</Text> and{" "}
                <Text variant="code">HAKU_SMTP_FROM</Text>.
              </Text>
            </div>
            <Status state="success">On</Status>
          </div>

          <div className="flex flex-wrap items-start justify-between gap-3 pt-4">
            <div className="flex flex-col gap-1">
              <Text variant="title">GitHub sign-in</Text>
              <Text variant="muted" size="xs">
                Allows Users to sign in to the console with GitHub.
              </Text>
              <Text variant="caption">
                Missing <Text variant="code">HAKU_GITHUB_CLIENT_ID</Text> and{" "}
                <Text variant="code">HAKU_GITHUB_CLIENT_SECRET</Text>.
              </Text>
            </div>
            <Status state="neutral">Off</Status>
          </div>
        </div>
      </section>

      <form onSubmit={handleSave} className="flex flex-col gap-8">
        <section className="flex flex-col gap-4 border border-border bg-card p-4 lit-edge">
          <div className="flex flex-col gap-1">
            <Text variant="heading" level={2}>
              Organization creation
            </Text>
            <Text variant="muted" size="xs">
              Stored in the Platform Registry and applied on every request with no restart.
            </Text>
          </div>

          <div className="flex items-start justify-between gap-4 border-t border-border pt-4">
            <div className="flex flex-col gap-1">
              <label htmlFor="allow-org-creation" className="cursor-pointer">
                <Text variant="title">Allow Users to create Organizations</Text>
              </label>
              <Text variant="muted" size="xs">
                When off, only an Administrator can create Organizations on a User&apos;s behalf.
              </Text>
            </div>
            <Switch
              id="allow-org-creation"
              checked={draft.allowOrganizationCreation}
              onCheckedChange={(checked) =>
                setDraft((prev) => ({ ...prev, allowOrganizationCreation: checked }))
              }
            />
          </div>
        </section>

        <section className="flex flex-col gap-4 border border-border bg-card p-4 lit-edge">
          <div className="flex flex-col gap-1">
            <Text variant="heading" level={2}>
              Default Storage Quotas
            </Text>
            <Text variant="muted" size="xs">
              Applied to newly created domains and Mail Accounts. Existing limits stay unchanged.
            </Text>
          </div>

          <div className="border-t border-border pt-4">
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="default-domain-quota">
                  Default domain Storage Quota (GB)
                </FieldLabel>
                <div className="flex flex-wrap items-center gap-4">
                  <Input
                    id="default-domain-quota"
                    type="number"
                    min={1}
                    step={1}
                    className="w-32"
                    disabled={draft.defaultDomainQuotaUnlimited}
                    value={draft.defaultDomainQuotaGb}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, defaultDomainQuotaGb: e.target.value }))
                    }
                  />
                  <label
                    htmlFor="default-domain-quota-unlimited"
                    className="flex cursor-pointer items-center gap-2"
                  >
                    <Checkbox
                      id="default-domain-quota-unlimited"
                      checked={draft.defaultDomainQuotaUnlimited}
                      onCheckedChange={(checked) =>
                        setDraft((prev) => ({
                          ...prev,
                          defaultDomainQuotaUnlimited: Boolean(checked),
                        }))
                      }
                    />
                    <Text size="xs">Unlimited</Text>
                  </label>
                </div>
                <FieldDescription>
                  Total distinct Message Objects a new Primary Domain and its linked domains may
                  hold.
                </FieldDescription>
              </Field>

              <Field>
                <FieldLabel htmlFor="default-account-quota">
                  Default Mail Account Storage Quota (GB)
                </FieldLabel>
                <div className="flex flex-wrap items-center gap-4">
                  <Input
                    id="default-account-quota"
                    type="number"
                    min={1}
                    step={1}
                    className="w-32"
                    disabled={draft.defaultAccountQuotaUnlimited}
                    value={draft.defaultAccountQuotaGb}
                    onChange={(e) =>
                      setDraft((prev) => ({ ...prev, defaultAccountQuotaGb: e.target.value }))
                    }
                  />
                  <label
                    htmlFor="default-account-quota-unlimited"
                    className="flex cursor-pointer items-center gap-2"
                  >
                    <Checkbox
                      id="default-account-quota-unlimited"
                      checked={draft.defaultAccountQuotaUnlimited}
                      onCheckedChange={(checked) =>
                        setDraft((prev) => ({
                          ...prev,
                          defaultAccountQuotaUnlimited: Boolean(checked),
                        }))
                      }
                    />
                    <Text size="xs">Unlimited</Text>
                  </label>
                </div>
                <FieldDescription>
                  Default per-Mail-Account Storage Quota when no override is set.
                </FieldDescription>
              </Field>
            </FieldGroup>
          </div>
        </section>

        <div className="flex items-center justify-end gap-3">
          {isDirty && (
            <Button type="button" variant="outline" onClick={handleReset}>
              Reset
            </Button>
          )}
          <Button type="submit" disabled={!isDirty}>
            Save changes
          </Button>
        </div>
      </form>
    </div>
  );
}
