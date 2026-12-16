// Pays a booking or request the partner made for a customer. With the fake gateway (development)
// the API stands in for the checkout; with Razorpay the standard checkout window opens.
import { api } from "./api";
import type { PayOrder } from "./types";

type Signature = { razorpayOrderId: string; razorpayPaymentId: string; razorpaySignature: string };

interface RazorpayWindow {
  Razorpay?: new (opts: Record<string, unknown>) => { open(): void; on(event: string, cb: (r: { error?: { description?: string } }) => void): void };
}

function loadRazorpay(): Promise<void> {
  if ((window as RazorpayWindow).Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("Couldn't open the payment window. Check your connection and try again."));
    document.body.appendChild(s);
  });
}

async function razorpay(order: PayOrder, label: string, prefill: { name: string; contact: string }): Promise<Signature> {
  await loadRazorpay();
  const Rzp = (window as RazorpayWindow).Razorpay!;
  return new Promise((resolve, reject) => {
    const rzp = new Rzp({
      key: order.keyId,
      order_id: order.orderId,
      amount: order.amount,
      currency: "INR",
      name: "PrimeCabs",
      description: label,
      prefill,
      handler: (r: { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string }) =>
        resolve({ razorpayOrderId: r.razorpay_order_id, razorpayPaymentId: r.razorpay_payment_id, razorpaySignature: r.razorpay_signature }),
      modal: { ondismiss: () => reject(new Error("Payment cancelled")) },
    });
    rzp.on("payment.failed", (r) => reject(new Error(r.error?.description ?? "Payment failed")));
    rzp.open();
  });
}

/** base: "/partner/book/seats/:id" or "/partner/book/requests/:id". */
export async function payFor(base: string, label: string, prefill: { name: string; contact: string }) {
  const order = await api<PayOrder>(`${base}/pay`, { method: "POST" });
  const sig =
    order.provider === "FAKE"
      ? await api<Signature>(`${base}/fake-checkout`, { method: "POST", body: { orderId: order.orderId } })
      : await razorpay(order, label, prefill);
  return api(`${base}/verify-payment`, { method: "POST", body: sig });
}
