// PROTOTYPE (#273): the small icons beside a label. Throwaway; never merge to main.
import type { PageKey } from "./ascii-icons";
import {
  BareMetalServer,
  ChartColumn,
  Earth,
  Email,
  Password,
  SendAlt,
  SettingsAdjust,
  Terminal,
  type CarbonIconType,
} from "./icons";

const marks: Record<PageKey, CarbonIconType> = {
  accounts: Email,
  domains: Earth,
  sending: SendAlt,
  metrics: ChartColumn,
  logs: Terminal,
  "api-keys": Password,
  settings: SettingsAdjust,
  "deployment-settings": BareMetalServer,
};

/** A small Carbon icon beside a label, dimmer than the label so the words come first. */
export function SmallIcon({ icon: Icon }: { icon: CarbonIconType }) {
  return (
    <span
      aria-hidden
      className="pointer-events-none grid size-4 shrink-0 place-items-center opacity-60 svg-icon-sm"
    >
      <Icon fill="currentColor" />
    </span>
  );
}

/** The small still mark of a page: the same subject as its `PageArt` in the header. */
export function PageMark({ page }: { page: PageKey }) {
  return <SmallIcon icon={marks[page]} />;
}
