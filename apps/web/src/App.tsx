import { useQuery } from "@tanstack/react-query";
import { client } from "./api";

async function getHealth(signal: AbortSignal) {
  const response = await client.health.$get({}, { init: { signal } });

  if (response.status === 503) {
    const body = await response.json();
    throw new Error(body.message);
  }

  if (!response.ok) throw new Error("API недоступен");

  return response.json();
}

export function App() {
  const health = useQuery({
    queryKey: ["health"],
    queryFn: ({ signal }) => getHealth(signal),
    enabled: false,
    retry: false,
  });

  return (
    <main>
      <h1>Состояние API</h1>
      <button
        type="button"
        disabled={health.isFetching}
        onClick={() => void health.refetch()}
      >
        {health.isFetching ? "Проверяем…" : "Проверить API"}
      </button>
      <p role="status">
        {health.isFetching
          ? null
          : health.isError
            ? health.error.message
            : health.data?.status}
      </p>
    </main>
  );
}
