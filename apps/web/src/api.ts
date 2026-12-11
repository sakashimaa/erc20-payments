import type { AppType } from "@erc20/api/app";
import { hc } from "hono/client";

const api = hc<AppType>(window.location.origin);
const checkout = api.api["checkout-sessions"][":id"];

export async function fetchCheckout(id: string, signal: AbortSignal) {
  const response = await checkout.$get(
    { param: { id } },
    { init: { signal, cache: "no-store" } },
  );

  const status: number = response.status;

  if (!response.ok) {
    throw new Error(
      status === 400 || status === 404
        ? "Сессия не найдена. Проверьте ссылку на оплату."
        : "Не удалось загрузить данные оплаты.",
    );
  }

  return response.json();
}

export type Checkout = Awaited<ReturnType<typeof fetchCheckout>>;
export type Invoice = Checkout["invoices"][number];

export async function selectNetwork(id: string, chainId: number) {
  const response = await checkout.invoice.$post({
    param: { id },
    json: { chainId },
  });
  const status: number = response.status;

  if (!response.ok && status !== 409) {
    if (status === 410) {
      throw new Error("Срок выбора сети истёк.");
    }

    throw new Error(
      status === 400
        ? "Эта сеть больше недоступна."
        : "Не удалось получить инвойс. Попробуйте ещё раз.",
    );
  }

  const body = await response.json();

  if ("error" in body) {
    if ("payments" in body.error && body.error.payments.length === 1) {
      return body.error.payments[0]!.invoiceId;
    }

    throw new Error("Проверьте инвойсы, по которым уже началась оплата.");
  }

  return body.id;
}

export async function fetchHealth(signal: AbortSignal) {
  const response = await api.health.$get({}, { init: { signal } });

  if (!response.headers.get("content-type")?.includes("application/json")) {
    throw new Error(`HTTP ${response.status} · API не вернул JSON`);
  }

  return { status: response.status, body: await response.json() };
}
