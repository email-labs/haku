import { useState } from "react";
import { Card } from "@haku/ui/components/card";
import {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
  PaginationSummary,
  paginationRange,
} from "@haku/ui/components/pagination";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@haku/ui/components/table";

const pageSize = 5;
const total = 312;
const pageCount = Math.ceil(total / pageSize);
const messages = Array.from({ length: total }, (_, i) => ({
  id: i,
  from: `sender${i + 1}@example.net`,
  subject: `Message ${i + 1}`,
}));

export function PaginationPages() {
  const [page, setPage] = useState(1);
  const rows = messages.slice((page - 1) * pageSize, page * pageSize);
  return (
    <div className="flex w-full flex-col gap-4">
      <Card className="gap-0 py-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>From</TableHead>
              <TableHead>Subject</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((row) => (
              <TableRow key={row.id}>
                <TableCell>{row.from}</TableCell>
                <TableCell>{row.subject}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>
      <Pagination>
        <PaginationSummary page={page} pageSize={pageSize} total={total} noun="messages" />
        <PaginationContent>
          <PaginationItem>
            <PaginationPrevious disabled={page === 1} onClick={() => setPage(page - 1)} />
          </PaginationItem>
          {paginationRange(page, pageCount).map((p, i) => (
            <PaginationItem key={p === "ellipsis" ? `gap-${i}` : p}>
              {p === "ellipsis" ? (
                <PaginationEllipsis />
              ) : (
                <PaginationLink
                  isActive={p === page}
                  aria-label={`Page ${p}`}
                  onClick={() => setPage(p)}
                >
                  {p}
                </PaginationLink>
              )}
            </PaginationItem>
          ))}
          <PaginationItem>
            <PaginationNext disabled={page === pageCount} onClick={() => setPage(page + 1)} />
          </PaginationItem>
        </PaginationContent>
      </Pagination>
    </div>
  );
}
