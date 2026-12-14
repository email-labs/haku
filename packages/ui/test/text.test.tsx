import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { Text } from "@haku/ui/components/text";

afterEach(cleanup);

describe("Text", () => {
  it("keeps each variant's line height next to its size", () => {
    const leading = {
      body: "leading-relaxed",
      muted: "leading-relaxed",
      title: "leading-snug",
      label: "leading-snug",
      caption: "leading-snug",
      stat: "leading-none",
    } as const;
    render(
      <>
        {Object.keys(leading).map((variant) => (
          <Text key={variant} variant={variant as keyof typeof leading}>
            {variant}
          </Text>
        ))}
        <Text variant="heading" level={2}>
          heading
        </Text>
      </>,
    );
    for (const [variant, expected] of Object.entries(leading)) {
      expect(screen.getByText(variant).className).toContain(expected);
    }
    expect(screen.getByText("heading").className).toContain("leading-snug");
  });

  it("renders a heading of the given level as that h element", () => {
    render(
      <Text variant="heading" level={2}>
        Title
      </Text>,
    );
    expect(screen.getByRole("heading", { level: 2, name: "Title" }).tagName).toBe("H2");
  });

  it("sets a heading in uppercase, whatever its level or size", () => {
    render(
      <Text variant="heading" level={4} size="xs">
        Section
      </Text>,
    );
    const heading = screen.getByRole("heading", { level: 4 });
    expect(heading.className).toContain("kicker");
  });

  it("sets a heading in the heading typeface and no other variant", () => {
    render(
      <>
        <Text variant="heading" level={2}>
          Title
        </Text>
        <Text>Body</Text>
        <Text variant="title">Name</Text>
      </>,
    );
    expect(screen.getByText("Title").className).toContain("font-heading");
    expect(screen.getByText("Body").className).not.toContain("font-heading");
    expect(screen.getByText("Name").className).not.toContain("font-heading");
  });

  it("sizes a heading by its level, and lets size override it", () => {
    render(
      <>
        <Text variant="heading" level={1}>
          One
        </Text>
        <Text variant="heading" level={2}>
          Two
        </Text>
        <Text variant="heading" level={3}>
          Three
        </Text>
        <Text variant="heading" level={2} size="xs">
          Small two
        </Text>
      </>,
    );
    expect(screen.getByText("One").className).toContain("text-2xl");
    expect(screen.getByText("Two").className).toContain("text-lg");
    expect(screen.getByText("Three").className).toContain("text-sm");
    expect(screen.getByText("Small two").className).toContain("text-xs");
  });

  it("gives title its medium weight, and numeric its tabular figures", () => {
    render(
      <>
        <Text variant="title">Name</Text>
        <Text numeric>1,284</Text>
      </>,
    );
    expect(screen.getByText("Name").className).toContain("font-medium");
    expect(screen.getByText("1,284").className).toContain("tabular-nums");
    expect(screen.getByText("Name").tagName).toBe("SPAN");
  });

  it("renders body as a p", () => {
    render(<Text>Running text</Text>);
    expect(screen.getByText("Running text").tagName).toBe("P");
  });

  it("renders code as code", () => {
    render(<Text variant="code">a@b.c</Text>);
    expect(screen.getByText("a@b.c").tagName).toBe("CODE");
  });

  it("lets render override the element", () => {
    render(
      <Text variant="caption" render={<small />}>
        Fine print
      </Text>,
    );
    expect(screen.getByText("Fine print").tagName).toBe("SMALL");
  });
});
