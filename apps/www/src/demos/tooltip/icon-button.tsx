import { Glyph } from "@haku/ui/components/glyph";
import { Button } from "@haku/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@haku/ui/components/tooltip";

export function TooltipIconButton() {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="outline" size="icon" aria-label="Copy" />}>
        <Glyph name="copy" />
      </TooltipTrigger>
      <TooltipContent>Copy value</TooltipContent>
    </Tooltip>
  );
}
