import { AsciiBackground } from "@haku/ui/lib/ascii/background";
import type { ReactNode } from "react";

/** The page setup happens on: its content centred over the ASCII field. */
export function Backdrop({ children }: { children: ReactNode }) {
  return (
    <main className="relative isolate flex min-h-svh items-center justify-center p-4">
      <AsciiBackground />
      {children}
    </main>
  );
}
