import assert from "assert";
import { enrollmentsService } from "../services/enrollments.service";
import { ordersService } from "../services/orders.service";
import { enrollmentsRepository } from "../repositories/enrollments.repository";
import { usersRepository } from "../repositories/users.repository";
import { ordersRepository } from "../repositories/orders.repository";
import { paymentsRepository } from "../repositories/payments.repository";
import { pricingService } from "../services/pricing.service";
import { internshipService } from "../services/internship.service";
import { razorpayService } from "../services/razorpay.service";
import { db } from "../db";
import { ConflictError, NotFoundError, ValidationError } from "../errors";

async function expectReject(fn: () => Promise<any>, ErrorCtor: any, label: string) {
  let caught: any = null;
  try {
    await fn();
  } catch (err) {
    caught = err;
  }
  assert.ok(caught, `${label}: expected error to be thrown`);
  assert.ok(
    caught instanceof ErrorCtor,
    `${label}: expected ${ErrorCtor.name}, got ${caught?.constructor?.name}: ${caught?.message}`
  );
}

async function run() {
  const adminUser = { id: "admin_1", name: "Test Admin" };

  // In-memory state for mocked repositories & DB
  const usersById = new Map<string, any>();
  const usersByPhone = new Map<string, any>();
  const ordersById = new Map<string, any>();
  const enrollmentsList: any[] = [];
  const sheetPayNotifications: any[] = [];

  // Seed one existing user and one non-owner user
  usersById.set("user_existing", {
    id: "user_existing",
    phone: "9876543210",
    name: "Existing Student",
    role: "STUDENT",
    metadata: { email: "existing@unisole.org" },
    universityRollNumber: "ROLL123",
  });
  usersByPhone.set("9876543210", usersById.get("user_existing"));
  usersById.set("user_other", {
    id: "user_other",
    phone: "9111111111",
    name: "Other Student",
    role: "STUDENT",
  });

  // Patch repositories & services cleanly
  const origUsersGetById = usersRepository.getById;
  const origUsersGetByPhone = usersRepository.getByPhone;
  const origUsersCreate = usersRepository.create;
  const origEnrGetActive = enrollmentsRepository.getActiveByUserAndItem;
  const origEnrCreate = enrollmentsRepository.create;
  const origEnrGetById = enrollmentsRepository.getById;
  const origOrdersCreate = ordersRepository.create;
  const origOrdersGetById = ordersRepository.getById;
  const origPaymentsCreate = paymentsRepository.create;
  const origResolvePrice = pricingService.resolveItemPrice;
  const origNotifySheet = internshipService.notifyGoogleSheetPaymentPaid;
  const origRzpCreate = razorpayService.createOrder;
  const origDbUpdate = db.update;

  try {
    (usersRepository as any).getById = async (id: string) => usersById.get(id) || null;
    (usersRepository as any).getByPhone = async (phone: string) => usersByPhone.get(phone) || null;
    (usersRepository as any).create = async (data: any) => {
      const created = { id: `user_${usersById.size + 1}`, ...data };
      usersById.set(created.id, created);
      if (created.phone) usersByPhone.set(created.phone, created);
      return created;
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
      const created = { id: `enr_${enrollmentsList.length + 1}`, ...data };
      enrollmentsList.push(created);
      return created;
    };

    (enrollmentsRepository as any).getById = async (id: string) =>
      enrollmentsList.find((e) => e.id === id) || null;

    (ordersRepository as any).create = async (orderData: any, _items: any[]) => {
      const created = { id: `ord_${ordersById.size + 1}`, ...orderData };
      ordersById.set(created.id, created);
      return created;
    };

    (ordersRepository as any).getById = async (id: string) => ordersById.get(id) || null;
    (paymentsRepository as any).create = async (data: any) => ({ id: "pay_1", ...data });

    (pricingService as any).resolveItemPrice = async (_itemType: string, itemId: string) => ({
      title: `Track ${itemId}`,
      pricePaise: 99900,
    });

    (internshipService as any).notifyGoogleSheetPaymentPaid = async (payload: any) => {
      sheetPayNotifications.push(payload);
    };

    (razorpayService as any).createOrder = async (opts: any) => ({
      id: `rzp_ord_${opts.receipt}`,
      amount: opts.amountPaise,
      currency: opts.currency,
    });

    (db as any).update = (_table: any) => ({
      set: (updates: any) => ({
        where: (_cond: any) => {
          // Determine target order id: update the most recently matched order or updatePayLater/payDueOrder
          // In our controlled test, we inspect updates via a helper hook or update matching PENDING/first order
          const target = Array.from(ordersById.values()).pop();
          const updated = target ? { ...target, ...updates } : updates;
          if (target) ordersById.set(target.id, updated);
          return {
            returning: async () => [updated],
          };
        },
      }),
    });

    // 1. Validation & Edge cases for adminManualGrant
    await expectReject(
      () => enrollmentsService.adminManualGrant({ itemType: "PATHWAY", itemId: "cs-agentic" }, adminUser),
      ValidationError,
      "missing phone and userId"
    );

    await expectReject(
      () =>
        enrollmentsService.adminManualGrant(
          { phone: "9876543210", itemType: "PATHWAY", itemId: "cs-agentic", paymentMode: "INVALID" as any },
          adminUser
        ),
      ValidationError,
      "invalid paymentMode"
    );

    await expectReject(
      () =>
        enrollmentsService.adminManualGrant(
          { phone: "9876543210", itemType: "PATHWAY", itemId: "cs-agentic", paymentMode: "PAY_LATER" },
          adminUser
        ),
      ValidationError,
      "PAY_LATER missing dueDate"
    );

    await expectReject(
      () =>
        enrollmentsService.adminManualGrant(
          {
            phone: "123",
            itemType: "PATHWAY",
            itemId: "cs-agentic",
            paymentMode: "PAY_LATER",
            dueDate: "2027-01-15",
          },
          adminUser
        ),
      ValidationError,
      "invalid 10-digit phone"
    );

    await expectReject(
      () =>
        enrollmentsService.adminManualGrant(
          {
            phone: "9876543210",
            itemType: "PATHWAY",
            itemId: "cs-agentic",
            paymentMode: "PAY_LATER",
            dueDate: "2027-01-15",
            amountPaise: 0,
          },
          adminUser
        ),
      ValidationError,
      "PAY_LATER with zero amount"
    );

    // 2. Happy path: PAY_LATER by new phone + studentName
    const payLaterEnr = await enrollmentsService.adminManualGrant(
      {
        phone: "9988776655",
        studentName: "ravi kumar",
        itemType: "PATHWAY",
        itemId: "cs-agentic",
        paymentMode: "PAY_LATER",
        dueDate: "2027-01-20",
      },
      adminUser
    );
    assert.strictEqual(payLaterEnr.source, "ADMIN_MANUAL");
    assert.strictEqual(payLaterEnr.status, "ACTIVE");
    assert.ok(payLaterEnr.orderId, "Pay Later enrollment should link to an order");

    const payLaterUser = usersById.get(payLaterEnr.userId);
    assert.ok(payLaterUser, "Pay Later user should be created");
    assert.strictEqual(payLaterUser.name, "Ravi Kumar");
    assert.strictEqual(payLaterUser.signupSource, "ADMIN_MANUAL");

    const payLaterOrder = ordersById.get(payLaterEnr.orderId!);
    assert.strictEqual(payLaterOrder.status, "PENDING");
    assert.strictEqual(payLaterOrder.isPayLater, true);
    assert.strictEqual(payLaterOrder.totalPaise, 99900);
    assert.ok(payLaterOrder.dueDate.startsWith("2027-01-20"));
    assert.strictEqual(sheetPayNotifications.length, 0, "PAY_LATER should not notify sheet as PAID immediately");

    // Duplicate enrollment check
    await expectReject(
      () =>
        enrollmentsService.adminManualGrant(
          {
            phone: "9988776655",
            itemType: "PATHWAY",
            itemId: "cs-agentic",
            paymentMode: "FREE",
          },
          adminUser
        ),
      ConflictError,
      "duplicate active enrollment"
    );

    // 3. Happy path: CASH_PAID by existing userId -> notifies sheet immediately
    const cashEnr = await enrollmentsService.adminManualGrant(
      {
        userId: "user_existing",
        itemType: "PATHWAY",
        itemId: "ai-ml",
        paymentMode: "CASH_PAID",
        amountPaise: 50000,
      },
      adminUser
    );
    const cashOrder = ordersById.get(cashEnr.orderId!);
    assert.strictEqual(cashOrder.status, "PAID");
    assert.strictEqual(cashOrder.isPayLater, false);
    assert.strictEqual(cashOrder.totalPaise, 50000);
    assert.strictEqual(sheetPayNotifications.length, 1);
    assert.strictEqual(sheetPayNotifications[0].paymentId, "CASH_OFFLINE");

    // 4. Happy path: FREE grant
    const freeEnr = await enrollmentsService.adminManualGrant(
      {
        userId: "user_existing",
        itemType: "PATHWAY",
        itemId: "data-sci",
        paymentMode: "FREE",
      },
      adminUser
    );
    const freeOrder = ordersById.get(freeEnr.orderId!);
    assert.strictEqual(freeOrder.status, "PAID");
    assert.strictEqual(freeOrder.totalPaise, 0);
    assert.strictEqual(freeOrder.isPayLater, false);

    // 5. payDueOrder edge cases & happy path
    await expectReject(
      () => ordersService.payDueOrder("missing_ord", payLaterUser.id),
      NotFoundError,
      "non-existent order"
    );
    await expectReject(
      () => ordersService.payDueOrder(payLaterOrder.id, "user_other"),
      NotFoundError,
      "non-owner payDueOrder"
    );
    await expectReject(
      () => ordersService.payDueOrder(cashOrder.id, "user_existing"),
      ConflictError,
      "already PAID order"
    );

    // Create a non-Pay-Later pending order to test ValidationError
    const normalPending = await ordersRepository.create(
      {
        orderNumber: "ORD-NORMAL",
        userId: "user_existing",
        status: "PENDING",
        isPayLater: false,
        totalPaise: 50000,
      },
      []
    );
    await expectReject(
      () => ordersService.payDueOrder(normalPending.id, "user_existing"),
      ValidationError,
      "non-pay-later pending order"
    );

    // Valid payDueOrder on payLaterOrder
    const dueCheckout = await ordersService.payDueOrder(payLaterOrder.id, payLaterUser.id);
    assert.ok(dueCheckout.checkout.razorpayOrderId.startsWith("rzp_ord_"));
    assert.strictEqual(dueCheckout.checkout.amountPaise, 99900);
    assert.strictEqual(dueCheckout.checkout.orderId, payLaterOrder.id);

    // 6. updatePayLater edge cases & happy paths
    await expectReject(
      () => enrollmentsService.updatePayLater("missing_enr", { dueDate: "2027-02-01" }, adminUser),
      NotFoundError,
      "missing enrollment"
    );
    await expectReject(
      () => enrollmentsService.updatePayLater(payLaterEnr.id, { dueDate: "not-a-date" }, adminUser),
      ValidationError,
      "invalid dueDate in updatePayLater"
    );

    // Ensure payLaterOrder is the target in our mock db.update
    ordersById.delete(normalPending.id);
    ordersById.delete(payLaterOrder.id);
    ordersById.set(payLaterOrder.id, payLaterOrder);

    const updatedDue = await enrollmentsService.updatePayLater(
      payLaterEnr.id,
      { dueDate: "2027-02-10", markAsPaid: true, notes: "Paid in office cash" },
      adminUser
    );
    assert.strictEqual(updatedDue.status, "PAID");
    assert.ok(updatedDue.dueDate?.startsWith("2027-02-10"));
    assert.strictEqual(updatedDue.notes, "Paid in office cash");
    assert.strictEqual(sheetPayNotifications.length, 2, "markAsPaid should notify Google Sheet");

    console.log("ALL PAY LATER & CASH/FREE ENROLLMENT TESTS PASSED!");
  } finally {
    (usersRepository as any).getById = origUsersGetById;
    (usersRepository as any).getByPhone = origUsersGetByPhone;
    (usersRepository as any).create = origUsersCreate;
    (enrollmentsRepository as any).getActiveByUserAndItem = origEnrGetActive;
    (enrollmentsRepository as any).create = origEnrCreate;
    (enrollmentsRepository as any).getById = origEnrGetById;
    (ordersRepository as any).create = origOrdersCreate;
    (ordersRepository as any).getById = origOrdersGetById;
    (paymentsRepository as any).create = origPaymentsCreate;
    (pricingService as any).resolveItemPrice = origResolvePrice;
    (internshipService as any).notifyGoogleSheetPaymentPaid = origNotifySheet;
    (razorpayService as any).createOrder = origRzpCreate;
    (db as any).update = origDbUpdate;
  }
}

run().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
