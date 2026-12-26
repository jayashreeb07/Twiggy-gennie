import results from "@/evals/results.json";

export default function EvalsPage() {
  const r = results as any;
  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <a href="/" className="text-sm text-orange-700 underline">← Back to Genie</a>
      <h1 className="mt-3 text-3xl font-bold">Eval results</h1>
      {r.ranAt ? (
        <>
          <p className="mt-2 text-neutral-600">
            Ran {new Date(r.ranAt).toLocaleString()} · mode: {r.mode}. Reproduce with{" "}
            <code>npm run eval</code> against a running server.
          </p>
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ["Task success", `${r.passed}/${r.intents} (${r.successRate}%)`],
              ["Constraint violations", String(r.constraintViolations)],
              ["Avg tool calls", String(r.avgToolCalls)],
              ["Latency p50 / p95", `${r.latencyP50Ms}ms / ${r.latencyP95Ms}ms`],
            ].map(([label, value]) => (
              <div key={label} className="rounded-2xl border border-orange-100 bg-white p-4 shadow-sm">
                <div className="text-xs uppercase tracking-wide text-neutral-500">{label}</div>
                <div className="mt-1 text-xl font-bold">{value}</div>
              </div>
            ))}
          </div>
          <h2 className="mt-8 font-semibold">Adversarial MCP checks: {r.adversarial.passed}/{r.adversarial.total}</h2>
          <ul className="mt-2 space-y-1 text-sm">
            {r.adversarial.checks.map((c: any) => (
              <li key={c.name}>{c.pass ? "✅" : "❌"} {c.name}{c.detail ? ` (${c.detail})` : ""}</li>
            ))}
          </ul>
          <h2 className="mt-8 font-semibold">Per-intent results</h2>
          <div className="mt-2 overflow-x-auto rounded-2xl border border-orange-100 bg-white shadow-sm">
            <table className="w-full text-left text-sm">
              <thead><tr className="border-b bg-orange-50">
                <th className="p-3">#</th><th className="p-3">Intent</th>
                <th className="p-3">Result</th><th className="p-3">Notes</th>
              </tr></thead>
              <tbody>
                {r.results.map((x: any) => (
                  <tr key={x.id} className="border-b last:border-0">
                    <td className="p-3">{x.id}</td><td className="p-3">{x.text}</td>
                    <td className="p-3">{x.pass ? "✅" : "❌"}</td>
                    <td className="p-3 text-neutral-600">{x.failures.join("; ") || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="mt-4 text-neutral-600">
          No eval run committed yet. Start the server and run <code>npm run eval</code>.
        </p>
      )}
    </main>
  );
}
