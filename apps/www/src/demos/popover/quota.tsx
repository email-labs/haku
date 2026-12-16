import { useState } from "react";

import { Button } from "@haku/ui/components/button";
import { Field, FieldLabel } from "@haku/ui/components/field";
import { Input } from "@haku/ui/components/input";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverFooter,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from "@haku/ui/components/popover";

export function PopoverQuota() {
  const [open, setOpen] = useState(false);
  const [storageQuota, setStorageQuota] = useState("5");
  const [warn, setWarn] = useState("90");
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" />}>
        Mail account storage quota
      </PopoverTrigger>
      <PopoverContent align="start">
        <PopoverHeader>
          <PopoverTitle>Mail account storage quota</PopoverTitle>
          <PopoverDescription>Storage that hello@example.com may use.</PopoverDescription>
        </PopoverHeader>
        <Field>
          <FieldLabel htmlFor="popover-quota">Storage quota in GB</FieldLabel>
          <Input
            id="popover-quota"
            type="number"
            value={storageQuota}
            onChange={(event) => setStorageQuota(event.target.value)}
            min={1}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="popover-warn">Warn at percent</FieldLabel>
          <Input
            id="popover-warn"
            type="number"
            value={warn}
            onChange={(event) => setWarn(event.target.value)}
            min={1}
            max={100}
          />
        </Field>
        <PopoverFooter>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setStorageQuota("5");
              setWarn("90");
            }}
          >
            Reset
          </Button>
          <Button size="sm" onClick={() => setOpen(false)}>
            Save
          </Button>
        </PopoverFooter>
      </PopoverContent>
    </Popover>
  );
}
