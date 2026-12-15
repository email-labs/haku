import { Button } from "@haku/ui/components/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@haku/ui/components/tooltip";
import { CopySharp } from "pixelarticons/react/CopySharp.js";

export function TooltipIconButton() {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button variant="outline" size="icon" aria-label="Copy" />}>
        <CopySharp aria-hidden />
      </TooltipTrigger>
      <TooltipContent>Copy value</TooltipContent>
    </Tooltip>
  );
}
