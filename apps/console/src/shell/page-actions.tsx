/** Actions that belong to a page and can be started from elsewhere, which opens that page first. */
import type { Instance } from "@haku/sdk/management";
import { useRouter } from "@tanstack/react-router";
import { type ReactNode, createContext, useCallback, useContext, useEffect, useState } from "react";

import { isPageCovered } from "./overlays";

/** Each action with the page whose dialog it opens. */
export const pageActions = [
  { title: "Create mail account", to: "/$organizationId/$instanceId/mail-accounts" },
  { title: "Link domain", to: "/$organizationId/$instanceId/domains" },
] as const;

type PageAction = (typeof pageActions)[number];

type Asked = { readonly title: PageAction["title"]; readonly pathname: string };

const PageActionsContext = createContext<
  | {
      readonly asked: Asked | undefined;
      readonly ask: (asked: Asked | undefined) => void;
    }
  | undefined
>(undefined);

function usePageActions() {
  const actions = useContext(PageActionsContext);
  if (actions === undefined) {
    throw new Error("An action of a page needs a PageActionsProvider around it");
  }
  return actions;
}

/** Remembers the action that was asked for until its page takes it, or another page is opened. */
export function PageActionsProvider({ children }: { readonly children: ReactNode }) {
  const [asked, ask] = useState<Asked>();
  const router = useRouter();
  useEffect(
    () =>
      router.subscribe("onBeforeNavigate", ({ toLocation: { pathname } }) =>
        ask((current) => (current?.pathname === pathname ? current : undefined)),
      ),
    [router],
  );
  return <PageActionsContext value={{ asked, ask }}>{children}</PageActionsContext>;
}

/**
 * `start` opens the page of an action for an Instance and has it start there. `forget` drops an
 * action whose page is still loading.
 */
export function useAskForPageAction() {
  const { ask } = usePageActions();
  const router = useRouter();
  const start = ({ title, to }: PageAction, { id, organizationId }: Instance) => {
    const target = { to, params: { organizationId, instanceId: id } };
    ask({ title, pathname: router.buildLocation(target).pathname });
    // Not awaited: the router itself shows a page that fails to open.
    void router.navigate(target);
  };
  const forget = useCallback(() => ask(undefined), [ask]);
  return { start, forget };
}

/**
 * Runs `start` when this action was asked for. It is undefined while the page cannot offer the
 * action: with `loading` that may still change, and without it the page itself says what is missing.
 */
export function usePageAction(
  title: PageAction["title"],
  { start, loading }: { readonly start: (() => void) | undefined; readonly loading: boolean },
) {
  const { asked, ask } = usePageActions();
  useEffect(() => {
    if (asked?.title !== title || (start === undefined && loading)) {
      return;
    }
    ask(undefined);
    // The User may have opened something else while the page was loading.
    if (!isPageCovered()) {
      start?.();
    }
  }, [asked, ask, title, start, loading]);
}
