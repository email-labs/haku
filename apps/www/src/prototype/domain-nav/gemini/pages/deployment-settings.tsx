// PROTOTYPE (#273): shared mock page. Throwaway; never merge to main.
import { useState } from "react";
import { Button } from "@haku/ui/components/button";
import { Text } from "@haku/ui/components/text";
import { Input } from "@haku/ui/components/input";
import { Status } from "@haku/ui/components/status";

export function DeploymentSettingsPage() {
  const [saved, setSaved] = useState(false);
  return (
    <div className="grid max-w-192 gap-8">
      <section className="grid gap-3">
        <Text variant="heading" level={2}>
          Sign-in
        </Text>
        <div className="divide-y border lit-edge">
          <div className="flex items-center justify-between p-4">
            <Text>Transactional email</Text>
            <Status state="success">On</Status>
          </div>
          <div className="p-4">
            <div className="flex items-center justify-between">
              <Text>GitHub sign-in</Text>
              <Status state="neutral">Off</Status>
            </div>
            <Text variant="muted" size="xs" className="[overflow-wrap:anywhere]">
              Missing HAKU_GITHUB_CLIENT_SECRET
            </Text>
          </div>
        </div>
        <Text variant="muted" size="xs">
          Restart the api service after changing these settings.
        </Text>
      </section>
      <form
        className="grid gap-6"
        onChange={() => setSaved(false)}
        onSubmit={(e) => {
          e.preventDefault();
          setSaved(true);
        }}
      >
        <section className="grid gap-3">
          <Text variant="heading" level={2}>
            Organization creation
          </Text>
          <label className="flex items-center gap-2">
            <input type="checkbox" defaultChecked />
            <Text render={<span />}>Allow users to create organizations</Text>
          </label>
        </section>
        <section className="grid gap-3">
          <Text variant="heading" level={2}>
            Default storage quotas
          </Text>
          <Text variant="muted">Applies to new primary domains and their mail accounts.</Text>
          <div className="grid gap-4 sm:grid-cols-2">
            {["Per primary domain (GB)", "Per mail account (GB)"].map((label, i) => (
              <label className="grid gap-2" key={label}>
                <Text variant="label">{label}</Text>
                <Input type="number" min={1} required defaultValue={i === 0 ? 100 : 5} />
              </label>
            ))}
          </div>
        </section>
        <div className="flex items-center gap-3">
          <Button type="submit">Save changes</Button>
          <Text aria-live="polite" tone="success">
            {saved ? "Changes saved" : ""}
          </Text>
        </div>
      </form>
    </div>
  );
}
