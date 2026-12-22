/** The console is a static TanStack Start build. Its router owns browser paths. */
import { NotFound } from "@haku/contract/problems";
import { Effect } from "effect";
import { HttpRouter, HttpServerRespondable, HttpServerResponse } from "effect/http";

const root = import.meta.dir + "/../../console/dist/client";
const reserved = /^\/(?:v1|api|billing)(?:\/|$)/;

/** Serve built assets and the client shell without swallowing unknown API routes. */
export const consoleRoutes = HttpRouter.add("GET", "/*", (request) =>
  Effect.gen(function* () {
    const path = new URL(request.url, "http://localhost").pathname;
    if (reserved.test(path)) return yield* HttpServerRespondable.toResponse(new NotFound());
    const asset = /^\/assets\/[\w.-]+$/.test(path) || path === "/THIRD_PARTY_NOTICES.md";
    const file = Bun.file(root + (asset ? path : "/index.html"));
    if (!(yield* Effect.promise(() => file.exists()))) {
      return yield* HttpServerRespondable.toResponse(new NotFound());
    }
    return HttpServerResponse.fromWeb(
      new Response(file, {
        headers: {
          "cache-control":
            path.startsWith("/assets/") && asset
              ? "public, max-age=31536000, immutable"
              : "no-cache",
        },
      }),
    );
  }),
);
