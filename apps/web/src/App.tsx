import { useQuery } from "@tanstack/react-query";
import { fetchHealth } from "./api";

export function App() {
  const health = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => fetchHealth(signal),
    retry: false,
  });

  return (
    <main className="mx-auto my-9 max-w-[35rem] rounded-sm border border-border bg-surface p-5">
      <h1 className="mb-2 text-[2rem] leading-[1.3] font-bold">Проверка API</h1>
      <header className="border-b border-border pb-4">
        <code>GET /health</code>
      </header>
      <section aria-live="polite" className="my-4 space-y-4 font-semibold">
        {health.isPending && <p>Ожидание ответа…</p>}
        {health.isError && <p className="text-error">{health.error.message}</p>}
        {health.isSuccess && (
          <>
            <p
              className={
                health.data.status === 200 ? "text-success" : "text-error"
              }
            >
              HTTP {health.data.status}
            </p>
            <pre className="rounded-sm bg-inset p-3.5 font-mono font-normal wrap-anywhere whitespace-pre-wrap">
              {JSON.stringify(health.data.body, null, 2)}
            </pre>
          </>
        )}
      </section>
      <button
        className="cursor-pointer rounded-sm bg-action px-4 py-2 font-semibold text-white focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-wait disabled:opacity-65"
        disabled={health.isFetching}
        onClick={() => void health.refetch()}
      >
        {health.isFetching ? "Проверяем…" : "Проверить снова"}
      </button>
    </main>
  );
}
