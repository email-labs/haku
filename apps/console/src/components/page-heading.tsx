/** The header that the pages beside the sidebar share. */
import {
  PageHeader,
  PageHeaderActions,
  PageHeaderRow,
  PageHeaderTitle,
} from "@haku/ui/components/page-header";
import { AsciiIcon } from "@haku/ui/lib/ascii/icon";
import type { ComponentProps, ReactNode } from "react";

/** The top of every page beside the sidebar: its icon, its title and what can be done on it. */
export function PageHeading({
  icon,
  title,
  detail,
  actions,
}: {
  readonly icon: ComponentProps<typeof AsciiIcon>["name"];
  readonly title: string;
  /** One line under the title, about what the page shows. */
  readonly detail: ReactNode;
  readonly actions?: ReactNode;
}) {
  return (
    <PageHeader>
      <PageHeaderRow className="items-center">
        <div className="flex min-w-0 items-center gap-4 md:gap-6">
          <AsciiIcon name={icon} className="w-18 md:w-25" />
          <div className="flex min-w-0 flex-col gap-1">
            <PageHeaderTitle className="wrap-anywhere">{title}</PageHeaderTitle>
            {detail}
          </div>
        </div>
        {actions !== undefined && (
          <PageHeaderActions className="flex-wrap">{actions}</PageHeaderActions>
        )}
      </PageHeaderRow>
    </PageHeader>
  );
}
