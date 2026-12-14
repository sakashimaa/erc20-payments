import type { Invoice } from "../api";

export function formatAmount(
  amount: string,
  decimals: number | null,
  asset: string,
) {
  if (decimals === null) {
    return `${amount} мин. ед. ${asset}`;
  }

  const padded = amount.padStart(decimals + 1, "0");
  const split = padded.length - decimals;
  const fraction = padded.slice(split).replace(/0+$/, "");

  return `${padded.slice(0, split)}${fraction ? "," + fraction : ""} ${asset}`;
}

export function hasPayment(invoice: Invoice) {
  return invoice.status !== "pending" && invoice.status !== "expired";
}
