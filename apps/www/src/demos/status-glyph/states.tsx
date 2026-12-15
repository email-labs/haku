import { StatusGlyph } from "@haku/ui/components/status-glyph";
import { Text } from "@haku/ui/components/text";

export function StatusGlyphStates() {
  return (
    <>
      {(["success", "error", "warning", "info", "neutral", "loading"] as const).map((state) => (
        <Text key={state} render={<span className="flex items-center gap-2" />} size="sm">
          <StatusGlyph state={state} />
          {state}
        </Text>
      ))}
    </>
  );
}
