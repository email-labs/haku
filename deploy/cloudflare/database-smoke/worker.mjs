import { runExperiment } from "./experiment.mjs";

function d1Database(binding) {
  return {
    async all(sql, ...params) {
      return (await binding.prepare(sql).bind(...params).all()).results;
    },
    batch(statements) {
      return binding.batch(statements.map(([sql, ...params]) => binding.prepare(sql).bind(...params)));
    },
  };
}

export default {
  async fetch(request, env) {
    if (request.method !== "POST") return new Response(null, { status: 405 });
    return Response.json(await runExperiment(d1Database(env.FIRST), d1Database(env.SECOND), crypto.randomUUID()));
  },
};
