import type { ComponentProps, ComponentType, ReactNode } from "react";
import { PageHeader, PageHeaderTitle } from "@haku/ui/components/page-header";
import { Text } from "@haku/ui/components/text";

/**
 * How a design page's MDX draws its elements. Every visible string goes through `Text`, so the
 * page takes the same type scale as the rest of the site. The page's `h1` is its `PageHeader`
 * title, so each page has one, from the same component as every console page.
 */
export const mdxComponents: Record<
  string,
  ComponentType<{ children?: ReactNode; href?: string }>
> = {
  h1: ({ children }) => (
    <PageHeader>
      <PageHeaderTitle>{children}</PageHeaderTitle>
    </PageHeader>
  ),
  h2: ({ children }) => (
    <Text variant="heading" level={2}>
      {children}
    </Text>
  ),
  p: ({ children }) => <Text>{children}</Text>,
  ul: ({ children }) => <ul className="flex list-disc flex-col gap-2 pl-4">{children}</ul>,
  li: ({ children }) => <Text render={<li />}>{children}</Text>,
  // Forwards every prop, so an `<a>` rendered by a component, such as a Button link, keeps its own.
  a: ({ children, ...props }: ComponentProps<"a">) => (
    <a className="link" {...props}>
      {children}
    </a>
  ),
  code: ({ children }) => <Text variant="code">{children}</Text>,
};
