import { useState } from "react";
import { Link } from "react-router";
import type { Checkout, Invoice } from "../api";
import { formatAmount, hasPayment } from "../checkout/format";
import { NetworkLabel } from "./NetworkLabel";

const labels = {
  pending: "Ожидает оплаты",
  detected: "Платёж обнаружен",
  paid: "Оплачено",
  underpaid: "Получена неполная сумма",
  overpaid: "Получено больше суммы инвойса",
  expired: "Срок оплаты истёк",
};

export function InvoiceDetails({
  checkout,
  invoice,
  now,
}: {
  checkout: Checkout;
  invoice: Invoice;
  now: number;
}) {
  const { session, invoices } = checkout;

  const [copyMessage, setCopyMessage] = useState("");

  const expired = Date.parse(invoice.expiresAt) <= now;
  const status =
    expired && invoice.status === "pending" ? "expired" : invoice.status;

  const otherPayment = invoices.find(
    (item) => item.id !== invoice.id && hasPayment(item),
  );
  const awaitingPayment =
    status === "pending" && !session.paidAt && !otherPayment;

  const sessionPath = `/checkout/${session.id}`;

  async function copyAddress() {
    try {
      await navigator.clipboard.writeText(invoice.address);

      setCopyMessage("Адрес скопирован");
    } catch {
      setCopyMessage("Выделите адрес и скопируйте его вручную.");
    }
  }

  return (
    <section className="space-y-4">
      <h2
        aria-live="polite"
        className="inline-block rounded-full bg-inset px-3 py-1 text-sm font-semibold"
      >
        {session.paidAt && status === "pending"
          ? "Сессия оплачена"
          : otherPayment && status === "pending"
            ? "Оплата началась в другой сети"
            : labels[status]}
      </h2>
      <div className="rounded-sm border border-border p-3">
        <NetworkLabel chainId={invoice.chainId} />
      </div>
      {awaitingPayment && (
        <div className="space-y-2">
          <h3 className="font-semibold">Адрес для оплаты</h3>
          <code className="block rounded-sm bg-inset p-3 break-all select-all">
            {invoice.address}
          </code>
          <button
            className="checkout-button w-full"
            onClick={() => void copyAddress()}
          >
            Скопировать адрес
          </button>
          {copyMessage && (
            <p role="status" className="text-sm">
              {copyMessage}
            </p>
          )}
        </div>
      )}
      {hasPayment(invoice) && (
        <p>
          Получено:{" "}
          {formatAmount(
            invoice.amountReceived,
            session.decimals,
            session.assetCode,
          )}
        </p>
      )}
      {awaitingPayment && (
        <p className="flex flex-wrap justify-between gap-2">
          Оплатить до{" "}
          <time className="font-semibold" dateTime={invoice.expiresAt}>
            {new Date(invoice.expiresAt).toLocaleString("ru-RU", {
              dateStyle: "short",
              timeStyle: "short",
            })}
          </time>
        </p>
      )}
      {otherPayment ? (
        <Link
          className="checkout-link"
          to={`${sessionPath}/invoices/${otherPayment.id}`}
        >
          К инвойсу с платежом
        </Link>
      ) : (
        !hasPayment(invoice) &&
        !session.paidAt &&
        Date.parse(session.expiresAt) > now &&
        session.supportedChainIds.some((id) => id !== invoice.chainId) && (
          <Link className="checkout-link" to={sessionPath}>
            Выбрать другую сеть
          </Link>
        )
      )}
    </section>
  );
}
