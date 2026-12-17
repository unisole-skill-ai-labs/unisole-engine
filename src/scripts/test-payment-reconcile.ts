import assert from "assert";
import crypto from "crypto";
import { paymentsService } from "../services/payments.service";
import { razorpayService } from "../services/razorpay.service";
import { ordersRepository } from "../repositories/orders.repository";
import { paymentsRepository } from "../repositories/payments.repository";
import { enrollmentsRepository } from "../repositories/enrollments.repository";
import { usersRepository } from "../repositories/users.repository";
import { internshipService } from "../services/internship.service";
import { db } from "../db";
import { NotFoundError, UnauthorizedError } from "../errors";

async function expectReject(fn: () => Promise<any>, ErrorCtor: any, label: string) {
  let caught: any = null;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, `${label}: expected error`);
  assert.ok(
    caught instanceof ErrorCtor,
    `${label}: expected ${ErrorCtor.name}, got ${caught?.constructor?.name}: ${caught?.message}`
  );
}

async function run() {
  const origSecret = process.env.RAZORPAY_WEBHOOK_SECRET;
  const origGetOrderById = ordersRepository.getById;
  const origGetOrderByRzp = ordersRepository.getByRazorpayOrderId;
  const origUpdateOrderStatus = ordersRepository.updateStatus;
  const origGetPayByOrder = paymentsRepository.getByProviderOrderId;
  const origPayCreate = paymentsRepository.create;
  const origPayUpdate = paymentsRepository.update;
  const origEnrGetActive = enrollmentsRepository.getActiveByUserAndItem;
  const origEnrCreate = enrollmentsRepository.create;
  const origUserGetById = usersRepository.getById;
  const origUserUpdate = usersRepository.update;
  const origNotifySheet = internshipService.notifyGoogleSheetPaymentPaid;
  const origFetchCaptured = razorpayService.fetchCapturedPaymentForOrder;
  const origDbSelect = db.select;
  const origDbUpdate = db.update;

  try {
    const ordersMap = new Map<string, any>();
    const paymentsMap = new Map<string, any>();
    const enrollmentsList: any[] = [];
    const sheetCalls: any[] = [];

    const testUser = {
      id: "usr_test_1",
      name: "Shalu",
      phone: "+916230399649",
      metadata: { email: "shalu@example.com" },
    };

    ordersMap.set("ord_pending_1", {
      id: "ord_pending_1",
      orderNumber: "ORD-20261217-TEST1",
      userId: "usr_test_1",
      status: "PENDING",
      isPayLater: false,
      totalPaise: 98800,
      currency: "INR",
      razorpayOrderId: "order_rzp_1",
      items: [{ itemType: "PATHWAY", itemId: "pwy_int_bca_genai", itemTitle: "Generative AI" }],
    });

    ordersMap.set("ord_paid_1", {
      id: "ord_paid_1",
      orderNumber: "ORD-20261217-PAID1",
      userId: "usr_test_1",
      status: "PAID",
      razorpayOrderId: "order_rzp_paid",
      items: [],
    });

    (usersRepository as any).getById = async (id: string) => (id === testUser.id ? testUser : null);
    (usersRepository as any).update = async () => testUser;
    (ordersRepository as any).getById = async (id: string) => ordersMap.get(id) || null;
    (ordersRepository as any).getByRazorpayOrderId = async (rzpId: string) =>
      Array.from(ordersMap.values()).find((o) => o.razorpayOrderId === rzpId) || null;
    (ordersRepository as any).updateStatus = async (id: string, status: string) => {
      const o = ordersMap.get(id);
      if (o) o.status = status;
      return o;
    };
    (paymentsRepository as any).getByProviderOrderId = async (rzpId: string) =>
      paymentsMap.get(rzpId) || null;
    (paymentsRepository as any).create = async (data: any) => {
      const p = { id: `pay_${paymentsMap.size + 1}`, ...data };
      paymentsMap.set(data.providerOrderId, p);
      return p;
    };
    (paymentsRepository as any).update = async (id: string, data: any) => {
      for (const p of paymentsMap.values()) {
        if (p.id === id) {
          Object.assign(p, data);
          return p;
        }
      }
      return null;
    };
    (enrollmentsRepository as any).getActiveByUserAndItem = async (
      userId: string,
      itemType: string,
      itemId: string
    ) =>
      enrollmentsList.find(
        (e) => e.userId === userId && e.itemType === itemType && e.itemId === itemId && e.status === "ACTIVE"
      ) || null;
    (enrollmentsRepository as any).create = async (data: any) => {
      const e = { id: `enr_${enrollmentsList.length + 1}`, ...data };
      enrollmentsList.push(e);
      return e;
    };
    (internshipService as any).notifyGoogleSheetPaymentPaid = async (payload: any) => {
      sheetCalls.push(payload);
    };
    (db as any).select = () => ({
      from: () => ({
        innerJoin: () => ({
          where: async () => [],
        }),
      }),
    });
    (db as any).update = () => ({
      set: () => ({
        where: async () => [],
      }),
    });

    // 1. Strict webhook signature check
    process.env.RAZORPAY_WEBHOOK_SECRET = "test_wh_secret_123";
    const sampleBody = {
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: "pay_wh_1",
            order_id: "order_rzp_1",
            status: "captured",
          },
        },
      },
    };
    const rawBody = JSON.stringify(sampleBody);

    await expectReject(
      () => paymentsService.handleWebhook(rawBody, undefined, sampleBody),
      UnauthorizedError,
      "missing webhook signature"
    );
    await expectReject(
      () => paymentsService.handleWebhook(rawBody, "bad_sig", sampleBody),
      UnauthorizedError,
      "invalid webhook signature"
    );

    // 2. Non-owner & already-paid guards for reconcileOrderWithGateway
    await expectReject(
      () => paymentsService.reconcileOrderWithGateway("ord_pending_1", "other_user"),
      NotFoundError,
      "non-owner reconcile"
    );

    const alreadyPaidRes = await paymentsService.reconcileOrderWithGateway("ord_paid_1", "usr_test_1");
    assert.strictEqual(alreadyPaidRes.reconciled, false);
    assert.strictEqual(alreadyPaidRes.alreadyPaid, true);

    // 3. No captured payment yet on Razorpay
    (razorpayService as any).fetchCapturedPaymentForOrder = async () => null;
    const notCapturedRes = await paymentsService.reconcileOrderWithGateway("ord_pending_1", "usr_test_1");
    assert.strictEqual(notCapturedRes.reconciled, false);
    assert.strictEqual(notCapturedRes.alreadyPaid, false);

    // 4. Captured payment exists -> reconcile fulfills order & creates single enrollment
    (razorpayService as any).fetchCapturedPaymentForOrder = async () => ({
      id: "pay_rzp_captured_1",
      status: "captured",
      order_id: "order_rzp_1",
    });

    // Fire reconcile + valid webhook concurrently to verify in-flight deduplication & idempotency
    const validSig = crypto
      .createHmac("sha256", process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(rawBody)
      .digest("hex");

    const [recRes, whRes] = await Promise.all([
      paymentsService.reconcileOrderWithGateway("ord_pending_1", "usr_test_1"),
      paymentsService.handleWebhook(rawBody, validSig, {
        ...sampleBody,
        payload: {
          payment: {
            entity: {
              id: "pay_rzp_captured_1",
              order_id: "order_rzp_1",
              status: "captured",
            },
          },
        },
      }),
    ]);

    assert.strictEqual(recRes.reconciled, true);
    assert.strictEqual(whRes.status, "success");
    assert.strictEqual(ordersMap.get("ord_pending_1").status, "PAID");
    assert.strictEqual(enrollmentsList.length, 1, "must not create duplicate enrollments");
    assert.strictEqual(sheetCalls.length, 1, "must notify Google Sheet only once");

    console.log("ALL PAYMENT RECONCILIATION & WEBHOOK TESTS PASSED!");
  } finally {
    process.env.RAZORPAY_WEBHOOK_SECRET = origSecret;
    (ordersRepository as any).getById = origGetOrderById;
    (ordersRepository as any).getByRazorpayOrderId = origGetOrderByRzp;
    (ordersRepository as any).updateStatus = origUpdateOrderStatus;
    (paymentsRepository as any).getByProviderOrderId = origGetPayByOrder;
    (paymentsRepository as any).create = origPayCreate;
    (paymentsRepository as any).update = origPayUpdate;
    (enrollmentsRepository as any).getActiveByUserAndItem = origEnrGetActive;
    (enrollmentsRepository as any).create = origEnrCreate;
    (usersRepository as any).getById = origUserGetById;
    (usersRepository as any).update = origUserUpdate;
    (internshipService as any).notifyGoogleSheetPaymentPaid = origNotifySheet;
    (razorpayService as any).fetchCapturedPaymentForOrder = origFetchCaptured;
    (db as any).select = origDbSelect;
    (db as any).update = origDbUpdate;
  }
}

run().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
