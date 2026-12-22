// PROTOTYPE (#273): the header every console page shares. Throwaway; never merge to main.
import {
  PageHeader,
  PageHeaderActions,
  PageHeaderRow,
  PageHeaderTitle,
} from "@haku/ui/components/page-header";
import { Text } from "@haku/ui/components/text";
import type { ReactNode } from "react";

import type { PageKey } from "./ascii-icons";
import { PageArt } from "./page-art";

/** Whose things a page shows: the chosen domain, all of them, or the Organization. */
export function Scope({ children }: { children: ReactNode }) {
  return (
    <Text variant="caption" render={<p />} className="wrap-anywhere">
      {children}
    </Text>
  );
}

export function PageHeading({
  page,
  title,
  scope,
  actions,
}: {
  page: PageKey;
  title: ReactNode;
  /** One line under the title: whose things the page shows. */
  scope: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <PageHeader>
      <PageHeaderRow className="items-center">
        <div className="flex min-w-0 items-center gap-4 md:gap-6">
          <PageArt key={page} page={page} className="w-20 md:w-28" />
          <div className="flex min-w-0 flex-col gap-1">
            <PageHeaderTitle className="flex-wrap gap-x-3 gap-y-1 wrap-anywhere">
              {title}
            </PageHeaderTitle>
            {scope}
          </div>
        </div>
        {actions && <PageHeaderActions className="flex-wrap">{actions}</PageHeaderActions>}
      </PageHeaderRow>
    </PageHeader>
  );
}
