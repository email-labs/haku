import { Card } from "@haku/ui/components/card";
import { ScrollArea } from "@haku/ui/components/scroll-area";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@haku/ui/components/table";
import { Text } from "@haku/ui/components/text";

const messages = Array.from({ length: 30 }, (_, i) => ({
  id: i,
  from: `sender${i + 1}@example.net`,
  subject: `Message ${i + 1} about the mail account`,
  at: `${String(9 + (i % 12)).padStart(2, "0")}:${String((i * 7) % 60).padStart(2, "0")}`,
}));

export function ScrollLong() {
  return (
    <Card className="w-full gap-0 py-0">
      <ScrollArea aria-label="Mail" className="h-56 w-full">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>From</TableHead>
              <TableHead>Subject</TableHead>
              <TableHead>At</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {messages.map((message) => (
              <TableRow key={message.id}>
                <TableCell>{message.from}</TableCell>
                <TableCell>{message.subject}</TableCell>
                <Text render={<TableCell />} size="sm" tone="muted">
                  {message.at}
                </Text>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </ScrollArea>
    </Card>
  );
}
