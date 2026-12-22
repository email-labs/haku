// PROTOTYPE (#273): the one layout behind Settings and Deployment settings. Throwaway; never merge to main.
import { Button } from "@haku/ui/components/button";
import { Card } from "@haku/ui/components/card";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  InputGroupText,
} from "@haku/ui/components/input-group";
import { Label } from "@haku/ui/components/label";
import { Text } from "@haku/ui/components/text";
import { cn } from "@haku/ui/lib/utils";
import { createContext, useContext, useId, type ComponentProps, type ReactNode } from "react";

/** A titled part of a page, as wide as the page itself. */
export function Section({
  title,
  hint,
  action,
  children,
}: {
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <Text variant="heading" level={2} size="sm">
            {title}
          </Text>
          {hint && (
            <Text variant="caption" render={<p />} className="wrap-anywhere">
              {hint}
            </Text>
          )}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A frame of `SettingsRow`s under each other. */
export function SettingsCard({
  destructive = false,
  children,
}: {
  destructive?: boolean;
  children: ReactNode;
}) {
  return (
    <Card className={cn("gap-0 divide-y py-0", destructive && "border-destructive/40")}>
      {children}
    </Card>
  );
}

/** A `SettingsCard` that is saved as a whole, by the one button at its foot. */
export function SettingsForm({
  changed,
  onSave,
  children,
}: {
  changed: boolean;
  onSave: () => void;
  children: ReactNode;
}) {
  return (
    <form
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (changed) onSave();
      }}
    >
      <SettingsCard>
        {children}
        <div className="flex justify-end px-4 py-3">
          {/* Filled only while there is something to save, so two forms never compete for the eye. */}
          <Button type="submit" variant={changed ? "default" : "outline"} disabled={!changed}>
            Save changes
          </Button>
        </div>
      </SettingsCard>
    </form>
  );
}

interface RowIds {
  readonly control: string;
  readonly help: string | undefined;
}
const RowContext = createContext<RowIds | null>(null);

/** The props that tie a control to the label and help of the row it stands in. */
export function useSettingsRow() {
  const ids = useContext(RowContext);
  if (!ids) throw new Error("useSettingsRow must be used inside SettingsRow");
  return { id: ids.control, "aria-describedby": ids.help };
}

/**
 * What a setting is on the left, and its control on the right. A `wide` control fills one shared
 * column, so all of them start and end on the same lines; any other sits against its right edge.
 */
export function SettingsRow({
  label,
  help,
  wide = false,
  labelled = true,
  children,
}: {
  label: ReactNode;
  help?: ReactNode;
  wide?: boolean;
  /** False when the row holds a value or a button rather than a form control to name. */
  labelled?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const ids = { control: `${id}-control`, help: help ? `${id}-help` : undefined };
  return (
    <div
      className={cn(
        "flex gap-x-8 gap-y-3 px-4 py-4",
        wide ? "flex-col sm:flex-row sm:items-center" : "items-center",
      )}
    >
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <Text size="xs" tone="foreground" render={<div />} className="wrap-anywhere">
          {labelled ? (
            <Label htmlFor={ids.control} className="inline">
              {label}
            </Label>
          ) : (
            label
          )}
        </Text>
        {help && (
          <Text variant="caption" render={<p />} id={ids.help} className="wrap-anywhere">
            {help}
          </Text>
        )}
      </div>
      <div className={cn("flex shrink-0 justify-end", wide && "w-full *:w-full sm:w-80")}>
        <RowContext value={ids}>{children}</RowContext>
      </div>
    </div>
  );
}

type GigabytesProps = Omit<ComponentProps<typeof InputGroupInput>, "type">;

/** The size in GB a `SettingsRow` holds. */
export function GigabytesInput(props: GigabytesProps) {
  return <GigabytesField {...useSettingsRow()} {...props} />;
}

/** A size in GB, with its unit inside the field. */
export function GigabytesField(props: GigabytesProps) {
  return (
    <InputGroup>
      <InputGroupInput inputMode="decimal" placeholder="Unlimited" autoComplete="off" {...props} />
      <InputGroupAddon align="inline-end" className="pr-3">
        <InputGroupText>GB</InputGroupText>
      </InputGroupAddon>
    </InputGroup>
  );
}
