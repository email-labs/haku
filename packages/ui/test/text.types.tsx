import { Text } from "@haku/ui/components/text";

// Checked by `bun run typecheck`: each `@ts-expect-error` fails the build if the line compiles.

// @ts-expect-error a heading needs a level
export const headingWithoutLevel = <Text variant="heading">Title</Text>;

export const levelSeven = (
  <Text
    variant="heading"
    // @ts-expect-error levels stop at 6
    level={7}
  >
    Title
  </Text>
);

export const bodyWithLevel = (
  <Text
    variant="body"
    // @ts-expect-error only headings take a level
    level={2}
  >
    Text
  </Text>
);

// @ts-expect-error the default variant is body, which takes no level
export const defaultWithLevel = <Text level={2}>Text</Text>;

export const headingWithLevel = (
  <Text variant="heading" level={1}>
    Fine
  </Text>
);

export const plain = <Text>Fine</Text>;
