// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import { StatusMark } from "@haku/ui/components/status-mark";
import { Switch } from "@haku/ui/components/switch";
import { useState } from "react";
import { toast } from "sonner";

import {
  GigabytesInput,
  Section,
  SettingsCard,
  SettingsForm,
  SettingsRow,
  useSettingsRow,
} from "../settings-layout";
import { parseLimit } from "./mock-utils";

interface Defaults {
  readonly creation: boolean;
  readonly domainGb: string;
  readonly accountGb: string;
}

function CreationSwitch({
  checked,
  onChange,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return <Switch {...useSettingsRow()} checked={checked} onCheckedChange={onChange} />;
}

export function DeploymentSettingsPage() {
  const [saved, setSaved] = useState<Defaults>({ creation: true, domainGb: "100", accountGb: "5" });
  const [draft, setDraft] = useState(saved);
  const change = (patch: Partial<Defaults>) => setDraft((now) => ({ ...now, ...patch }));
  const changed =
    draft.creation !== saved.creation ||
    draft.domainGb !== saved.domainGb ||
    draft.accountGb !== saved.accountGb;

  return (
    <>
      <Section
        title="Sign-in"
        hint="Set in the deployment's environment. Restart the api service after a change."
      >
        <SettingsCard>
          <SettingsRow
            label="Transactional email"
            help="Sends sign-in links to users."
            labelled={false}
          >
            <StatusMark state="success">On</StatusMark>
          </SettingsRow>
          <SettingsRow
            label="GitHub sign-in"
            help="Missing HAKU_GITHUB_CLIENT_SECRET."
            labelled={false}
          >
            <StatusMark state="neutral">Off</StatusMark>
          </SettingsRow>
        </SettingsCard>
      </Section>

      <Section title="Organizations" hint="Applies at once, without a restart.">
        <SettingsForm
          changed={changed}
          onSave={() => {
            if (parseLimit(draft.domainGb) === null || parseLimit(draft.accountGb) === null) {
              toast.error(
                "Enter each storage quota as 0.1 GB or more, or leave it blank for no limit.",
              );
              return;
            }
            setSaved(draft);
            toast.success("Deployment settings saved");
          }}
        >
          <SettingsRow
            label="Organization creation"
            help="Users can create organizations of their own."
          >
            <CreationSwitch
              checked={draft.creation}
              onChange={(creation) => change({ creation })}
            />
          </SettingsRow>
          <SettingsRow
            wide
            label="Default storage quota per domain"
            help="Given to each new primary domain. Blank means unlimited."
          >
            <GigabytesInput
              value={draft.domainGb}
              onChange={(event) => change({ domainGb: event.target.value })}
            />
          </SettingsRow>
          <SettingsRow
            wide
            label="Default storage quota per mail account"
            help="Given to each new primary domain as its own default. Blank means unlimited."
          >
            <GigabytesInput
              value={draft.accountGb}
              onChange={(event) => change({ accountGb: event.target.value })}
            />
          </SettingsRow>
        </SettingsForm>
      </Section>
    </>
  );
}
