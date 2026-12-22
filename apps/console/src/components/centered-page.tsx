import { Logo } from "@haku/ui/components/logo";
import { PageHeader, PageHeaderTitle } from "@haku/ui/components/page-header";
import type { ReactNode } from "react";

/** A page that stands alone, outside the signed-in console, such as sign-in. */
export function CenteredPage({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-svh w-full max-w-md flex-col justify-center gap-6 p-6">
      <PageHeader>
        <Logo label="Haku" className="size-8" />
        <PageHeaderTitle>{title}</PageHeaderTitle>
      </PageHeader>
      {children}
    </main>
  );
}
