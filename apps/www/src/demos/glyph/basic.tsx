import { Glyph } from "@haku/ui/components/glyph";
import { Text } from "@haku/ui/components/text";

export function GlyphBasic() {
  return (
    <div className="flex flex-wrap gap-4">
      <Text render={<span className="inline-flex items-center gap-2" />}>
        <Glyph name="search" />
        Search
      </Text>
      <Text render={<span className="inline-flex items-center gap-2" />}>
        <Glyph name="plus" />
        Add domain
      </Text>
    </div>
  );
}
