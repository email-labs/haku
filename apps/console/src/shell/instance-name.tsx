/** How the console names an Instance: by its Primary Domain, marked when it needs attention. */
import type { Instance } from "@haku/sdk/management";
import { StatusGlyph } from "@haku/ui/components/status-glyph";

/** An Instance's name. Until one of them is verified, several can have the same. */
export const nameOf = ({ primaryDomain }: Instance) => primaryDomain.name;

/** What the console says about an Instance beside its name, if anything needs attention. */
export const attentionOf = ({ primaryDomain }: Instance) =>
  primaryDomain.status === "pending" ? "Not verified yet" : undefined;

/** The name of an Instance in a list to choose from. */
export function InstanceName({
  instance,
  className,
}: {
  readonly instance: Instance;
  readonly className: string;
}) {
  const attention = attentionOf(instance);
  return (
    <>
      <span className={className}>{nameOf(instance)}</span>
      {attention !== undefined && (
        <>
          <StatusGlyph state="warning" />
          <span className="sr-only">{attention}</span>
        </>
      )}
    </>
  );
}
