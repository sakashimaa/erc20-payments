import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { BrowserRouter, Route, Routes } from "react-router";
import { CheckoutPage } from "./checkout/CheckoutPage";
import "./style.css";

const queryClient = new QueryClient();
const root = document.getElementById("root");

if (root) {
  createRoot(root).render(
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<App />} />
          <Route path="/checkout/:sessionId" element={<CheckoutPage />} />
          <Route
            path="/checkout/:sessionId/invoices/:invoiceId"
            element={<CheckoutPage />}
          />
          <Route
            path="*"
            element={
              <main className="checkout-card">Страница не найдена.</main>
            }
          />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>,
  );
}
