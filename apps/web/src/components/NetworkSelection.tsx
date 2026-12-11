import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "react-router";
import { selectNetwork, type Checkout } from "../api";
import { hasPayment } from "../checkout/format";
import { NetworkLabel } from "./NetworkLabel";

export function NetworkSelection({
  checkout,
  now,
}: {
  checkout: Checkout;
  now: number;
}) {
  const { session, invoices } = checkout;

  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const paymentInvoices = invoices.filter(hasPayment);

  const expired = Date.parse(session.expiresAt) <= now;

  const canSelect = !session.paidAt && !expired && paymentInvoices.length === 0;
  const resume = paymentInvoices.length ? paymentInvoices : invoices;

  const select = useMutation({
    mutationFn: (chainId: number) => selectNetwork(session.id, chainId),
    onSuccess: async (invoiceId) => {
      await queryClient.invalidateQueries({
        queryKey: ["checkout", session.id],
      });

      await navigate(`/checkout/${session.id}/invoices/${invoiceId}`);
    },
    onError: () =>
      queryClient.invalidateQueries({ queryKey: ["checkout", session.id] }),
  });

  if (!canSelect) {
    const title = session.paidAt
      ? "Сессия оплачена"
      : paymentInvoices.length
        ? "Оплата уже началась"
        : "Срок выбора сети истёк";

    return (
      <section>
        <h2 className="checkout-heading">{title}</h2>
        {resume.map((invoice) => (
          <Link
            className="network-row"
            key={invoice.id}
            to={`invoices/${invoice.id}`}
          >
            <NetworkLabel chainId={invoice.chainId} />
            <span>К инвойсу →</span>
          </Link>
        ))}
      </section>
    );
  }

  return (
    <section>
      <h2 className="checkout-heading">Выберите сеть</h2>
      {session.supportedChainIds.length === 0 && (
        <p>Для этой сессии нет доступных сетей.</p>
      )}
      {session.supportedChainIds.map((chainId) => {
        const existing = invoices.find(
          (invoice) => invoice.chainId === chainId,
        );
        const unavailable =
          existing &&
          (existing.status === "expired" ||
            Date.parse(existing.expiresAt) <= now);

        return (
          <button
            key={chainId}
            className="network-row"
            disabled={select.isPending || unavailable}
            onClick={() => select.mutate(chainId)}
          >
            <NetworkLabel chainId={chainId} />
            {unavailable ? (
              <span className="text-sm">Инвойс истёк</span>
            ) : (
              <span aria-hidden="true" className="text-xl">
                ›
              </span>
            )}
          </button>
        );
      })}
      {select.isPending && (
        <p role="status" className="mt-3">
          Готовим адрес…
        </p>
      )}
      {select.isError && (
        <p role="alert" className="mt-3 text-error">
          {select.error.message}
        </p>
      )}
    </section>
  );
}
