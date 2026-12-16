import { migrations } from "./worker-migrations.mjs";
import { runMigrationExperiment } from "./experiment.mjs";

function d1Adapter(binding) {
  return {
    async all(sql, ...params) {
      const stmt = params.length > 0 ? binding.prepare(sql).bind(...params) : binding.prepare(sql);
      return (await stmt.all()).results;
    },
    async execSingle(sql) {
      await binding.prepare(sql).run();
    },
    async batch(statements) {
      await binding.batch(
        statements.map(([sql, ...params]) =>
          params.length > 0 ? binding.prepare(sql).bind(...params) : binding.prepare(sql),
        ),
      );
    },
  };
}

export default {
  async fetch(request, env) {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    const url = new URL(request.url);
    const backend = url.searchParams.get("backend") ?? "cloudflare-d1";
    const result = await runMigrationExperiment(d1Adapter(env.DB), migrations, {
      backend,
      runTag: crypto.randomUUID().slice(0, 8),
    });
    return Response.json(result);
  },
};
