import { Button } from "@haku/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@haku/ui/components/dropdown-menu";
import { CopySharp } from "pixelarticons/react/CopySharp.js";
import { MoreVerticalSharp } from "pixelarticons/react/MoreVerticalSharp.js";
import { RefreshSharp } from "pixelarticons/react/RefreshSharp.js";
import { TrashSharp } from "pixelarticons/react/TrashSharp.js";

export function DropdownMenuActions() {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="outline" size="icon" aria-label="More" />}>
        <MoreVerticalSharp aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem>
          <CopySharp aria-hidden /> Copy value
        </DropdownMenuItem>
        <DropdownMenuItem>
          <RefreshSharp aria-hidden /> Check again
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive">
          <TrashSharp aria-hidden /> Remove
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
