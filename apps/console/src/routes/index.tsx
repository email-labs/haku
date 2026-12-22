import { Logo } from "@haku/ui/components/logo";
import { PageHeader, PageHeaderTitle } from "@haku/ui/components/page-header";
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  component: () => (
    <main className="p-6">
      <PageHeader>
        <PageHeaderTitle>
          <Logo className="size-6" />
          Haku console
        </PageHeaderTitle>
      </PageHeader>
    </main>
  ),
});
