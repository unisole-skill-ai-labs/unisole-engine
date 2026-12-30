import Razorpay from "razorpay";
import crypto from "crypto";

export interface RazorpayCredentials {
  keyId: string;
  keySecret: string;
  webhookSecret?: string;
}

const DEFAULT_KEY_ID = "rzp_live_TZ6USoYRgfUZsQ";
const DEFAULT_KEY_SECRET = "qA2dxVKo42d4n9rHrDKYujUh";

export type SubsidizedPartnerCollege = "kotshera" | "dharampur_mandi";

export function isKotsheraCollege(input?: {
  collegeId?: string | null;
  collegeName?: string | null;
  collegeSlug?: string | null;
}): boolean {
  if (!input) return false;
  const id = String(input.collegeId || "").trim().toLowerCase();
  const slug = String(input.collegeSlug || "").trim().toLowerCase();
  const name = String(input.collegeName || "").trim().toLowerCase();
  if (id === "clg_1788090533427_4l5ig" || slug === "rggdc-kotshera-shimla") {
    return true;
  }
  return name.includes("kotshera") || name.includes("chaura maidan");
}

export function isDharampurMandiCollege(input?: {
  collegeId?: string | null;
  collegeName?: string | null;
  collegeSlug?: string | null;
}): boolean {
  if (!input) return false;
  const slug = String(input.collegeSlug || "").trim().toLowerCase();
  const name = String(input.collegeName || "").trim().toLowerCase();
  if (slug === "dsr-gdc-dharampur-mandi") {
    return true;
  }
  return (
    name.includes("sarvepalli") ||
    name.includes("radhakrishnan") ||
    name.includes("175040") ||
    (name.includes("dharampur") && name.includes("mandi"))
  );
}

export function getSubsidizedPartnerCollege(input?: {
  collegeId?: string | null;
  collegeName?: string | null;
  collegeSlug?: string | null;
}): SubsidizedPartnerCollege | null {
  if (isKotsheraCollege(input)) return "kotshera";
  if (isDharampurMandiCollege(input)) return "dharampur_mandi";
  return null;
}

export function getPartnerCollegeLabel(partner: SubsidizedPartnerCollege): string {
  return partner === "kotshera"
    ? "Kotshera College"
    : "Dr. Sarvepalli Radhakrishnan GDC Dharampur (Mandi)";
}

export function getKotsheraCollegeCode(): string {
  return String(process.env.KOTSHERA_COLLEGE_CODE || "KOTSHERA26").trim().toUpperCase();
}

export function getDharampurCollegeCode(): string {
  return String(process.env.DHARAMPUR_COLLEGE_CODE || "DHARAMPUR26").trim().toUpperCase();
}

export function verifyKotsheraCollegeCode(code?: unknown): boolean {
  const expected = getKotsheraCollegeCode();
  if (!expected) return false;
  return String(code || "").trim().toUpperCase() === expected;
}

export function verifyDharampurCollegeCode(code?: unknown): boolean {
  const expected = getDharampurCollegeCode();
  if (!expected) return false;
  return String(code || "").trim().toUpperCase() === expected;
}

export function verifyPartnerCollegeCode(
  partner: SubsidizedPartnerCollege,
  code?: unknown
): boolean {
  return partner === "kotshera"
    ? verifyKotsheraCollegeCode(code)
    : verifyDharampurCollegeCode(code);
}

export function getKotsheraRazorpayCredentials(): RazorpayCredentials | null {
  const keyId = String(process.env.KOTSHERA_RAZORPAY_KEY_ID || "").trim();
  const keySecret = String(process.env.KOTSHERA_RAZORPAY_KEY_SECRET || "").trim();
  const webhookSecret = String(process.env.KOTSHERA_RAZORPAY_WEBHOOK_SECRET || "").trim() || undefined;
  if (keyId && keySecret) {
    return { keyId, keySecret, webhookSecret };
  }
  return null;
}

function getClient(creds?: RazorpayCredentials | null): Razorpay | null {
  const keyId = creds?.keyId || process.env.RAZORPAY_KEY_ID || DEFAULT_KEY_ID;
  const keySecret = creds?.keySecret || process.env.RAZORPAY_KEY_SECRET || DEFAULT_KEY_SECRET;

  if (keyId && keySecret) {
    return new Razorpay({
      key_id: keyId,
      key_secret: keySecret,
    });
  }
  return null;
}

export const razorpayService = {
  getKeyId(creds?: RazorpayCredentials | null): string {
    return creds?.keyId || process.env.RAZORPAY_KEY_ID || DEFAULT_KEY_ID;
  },

  getKeySecret(creds?: RazorpayCredentials | null): string {
    return creds?.keySecret || process.env.RAZORPAY_KEY_SECRET || DEFAULT_KEY_SECRET;
  },

  isConfigured(): boolean {
    return true;
  },

  /**
   * Create an official Razorpay order with active credentials.
   */
  async createOrder(params: {
    amountPaise: number;
    currency?: string;
    receipt: string;
    notes?: Record<string, any>;
    credentials?: RazorpayCredentials | null;
  }): Promise<{ id: string; amount: number; currency: string; keyId: string }> {
    const { amountPaise, currency = "INR", receipt, notes = {}, credentials } = params;
    const client = getClient(credentials);
    const activeKeyId = this.getKeyId(credentials);

    if (client) {
      try {
        const order = await client.orders.create({
          amount: amountPaise,
          currency,
          receipt,
          notes: {
            ...notes,
            source: "unisole_engine",
          },
        });
        return {
          id: order.id,
          amount: Number(order.amount),
          currency: order.currency,
          keyId: activeKeyId,
        };
      } catch (error: any) {
        console.error("[RazorpayService] Order creation error:", error);
        throw new Error(error?.error?.description || error?.message || "Failed to create Razorpay order");
      }
    }

    // Fallback for offline simulation
    return {
      id: `order_${crypto.randomBytes(8).toString("hex")}`,
      amount: amountPaise,
      currency,
      keyId: activeKeyId,
    };
  },

  /**
   * Verify checkout HMAC signature from Razorpay Modal.
   */
  verifyPaymentSignature(params: {
    orderId: string;
    paymentId: string;
    signature: string;
    credentials?: RazorpayCredentials | null;
  }): boolean {
    const secret = this.getKeySecret(params.credentials);
    if (!secret) return true;

    try {
      const generatedSignature = crypto
        .createHmac("sha256", secret)
        .update(`${params.orderId}|${params.paymentId}`)
        .digest("hex");

      return generatedSignature === params.signature;
    } catch (err) {
      console.error("[RazorpayService] Signature verification exception:", err);
      return false;
    }
  },

  /**
   * Verify Razorpay Webhook signature (checks default secret, then Kotshera webhook secret if configured)
   */
  verifyWebhookSignature(rawBody: string | Buffer, signature: string): boolean {
    const primarySecret = process.env.RAZORPAY_WEBHOOK_SECRET || this.getKeySecret();
    const kotsheraCreds = getKotsheraRazorpayCredentials();
    const secretsToTry = [
      primarySecret,
      kotsheraCreds?.webhookSecret || kotsheraCreds?.keySecret || "",
    ].filter(Boolean);

    if (secretsToTry.length === 0) return true;

    try {
      return secretsToTry.some((sec) => {
        const generatedSignature = crypto
          .createHmac("sha256", sec)
          .update(rawBody)
          .digest("hex");
        return generatedSignature === signature;
      });
    } catch (err) {
      console.error("[RazorpayService] Webhook signature verification exception:", err);
      return false;
    }
  },

  /**
   * Authoritative verification directly via Razorpay Gateway API.
   * Fetches payment record from Razorpay servers to verify capture/authorization status.
   */
  async verifyPaymentWithGateway(
    paymentId: string,
    expectedOrderId?: string,
    credentials?: RazorpayCredentials | null
  ): Promise<boolean> {
    const client = getClient(credentials);
    if (!client) {
      console.warn("[RazorpayService] Cannot query gateway directly: client not initialized");
      return false;
    }

    try {
      const payment: any = await client.payments.fetch(paymentId);
      if (!payment) return false;

      const isPaid = payment.status === "captured" || payment.status === "authorized";
      if (!isPaid) {
        console.warn(`[RazorpayService] Payment ${paymentId} status is ${payment.status}, not captured/authorized`);
        return false;
      }

      if (expectedOrderId && payment.order_id && payment.order_id !== expectedOrderId) {
        console.warn(`[RazorpayService] Order ID mismatch for ${paymentId}: expected ${expectedOrderId}, got ${payment.order_id}`);
        return false;
      }

      return true;
    } catch (err: any) {
      console.error(`[RazorpayService] Direct payment fetch failed for ${paymentId}:`, err?.message || err);
      return false;
    }
  },

  /**
   * Fetch all payments attempted for a Razorpay order and return the first captured/authorized one.
   */
  async fetchCapturedPaymentForOrder(razorpayOrderId: string): Promise<{ id: string; status: string; order_id?: string } | null> {
    const client = getClient();
    if (!client || !razorpayOrderId) return null;

    try {
      const resp: any = await client.orders.fetchPayments(razorpayOrderId);
      const items: any[] = Array.isArray(resp?.items) ? resp.items : [];
      const captured = items.find((p) => p?.status === "captured");
      if (captured) return captured;
      const authorized = items.find((p) => p?.status === "authorized");
      return authorized || null;
    } catch (err) {
      console.error(`[RazorpayService] fetchCapturedPaymentForOrder failed for ${razorpayOrderId}:`, err);
      return null;
    }
  },
};
