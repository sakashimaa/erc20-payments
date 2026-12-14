import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useParams } from "react-router";
import { fetchCheckout } from "../api";
import { formatAmount } from "./format";
import { NetworkSelection } from "../components/NetworkSelection";
import { InvoiceDetails } from "../components/InvoiceDetails";

export function CheckoutPage() {
  const { sessionId = "", invoiceId } = useParams();

  const checkout = useQuery({
    queryKey: ["checkout", sessionId],
    queryFn: ({ signal }) => fetchCheckout(sessionId, signal),
    retry: false,
    refetchInterval: 10_000,
  });

  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    document.title = "Оплата · ERC-20 Payments";
    const timer = window.setInterval(() => setNow(Date.now()), 1000);

    return () => {
      window.clearInterval(timer);
      document.title = "Проверка API · ERC-20 Payments";
    };
  }, []);

  if (!checkout.data || checkout.isError) {
    return (
      <main className="checkout-card" aria-live="polite">
        {checkout.isError ? (
          <>
            <p role="alert">{checkout.error.message}</p>
            <button
              className="checkout-button mt-4"
              onClick={() => void checkout.refetch()}
            >
              Повторить
            </button>
          </>
        ) : (
          "Загружаем сессию…"
        )}
      </main>
    );
  }

  const { session, invoices } = checkout.data;
  const invoice = invoices.find((item) => item.id === invoiceId);

  return (
    <main className="checkout-card">
      <header className="mb-5 border-b border-border pb-5">
        <p>К оплате</p>
        <h1 className="mt-1 text-[2rem] leading-tight font-bold wrap-anywhere">
          {formatAmount(session.amount, session.decimals, session.assetCode)}
        </h1>
      </header>
      {invoiceId ? (
        invoice ? (
          <InvoiceDetails
            key={invoice.id}
            checkout={checkout.data}
            invoice={invoice}
            now={now}
          />
        ) : (
          <p role="alert">Инвойс не найден в этой сессии.</p>
        )
      ) : (
        <NetworkSelection key={session.id} checkout={checkout.data} now={now} />
      )}
    </main>
  );
}
