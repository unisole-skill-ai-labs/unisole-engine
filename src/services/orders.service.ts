import crypto from "crypto";
import { eq } from "drizzle-orm";
import { db, pool } from "../db";
import { ordersRepository, ListOrdersFilter } from "../repositories/orders.repository";
import { pricingService } from "./pricing.service";
import { collegePricingService } from "./college-pricing.service";
import {
  getKotsheraRazorpayCredentials,
  getPartnerCollegeLabel,
  getSubsidizedPartnerCollege,
  razorpayService,
  verifyPartnerCollegeCode,
} from "./razorpay.service";
import { authService } from "./auth.service";
import { usersRepository } from "../repositories/users.repository";
import { paymentsRepository } from "../repositories/payments.repository";
import { enrollmentsRepository } from "../repositories/enrollments.repository";
import { enrollmentsService } from "./enrollments.service";
import { Order, OrderItem, ItemType, OrderStatus, orders } from "../db/schema";
import { NotFoundError, ValidationError, ConflictError } from "../errors";
import { normalizePhone } from "../helpers/formatters";

export interface CreateOrderDto {
  userId?: string;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  items: Array<{
    itemType: ItemType;
    itemId: string;
    quantity?: number;
    metadata?: Record<string, any>;
  }>;
  couponCode?: string;
  notes?: string;
  metadata?: Record<string, any>;
}

export const ordersService = {
  /**
   * Create a standardized multi-item order with dynamic price resolution,
   * coupon evaluation, and Razorpay order ID preparation.
   */
  async createCheckoutOrder(dto: CreateOrderDto): Promise<{
    order: Order & { items: OrderItem[] };
    checkout: {
      orderId: string;
      orderNumber: string;
      razorpayOrderId: string;
      amountPaise: number;
      currency: string;
      customerName: string;
      customerEmail: string;
      customerPhone: string;
      keyId?: string;
    };
  }> {
    if (!dto.items || dto.items.length === 0) {
      throw new ValidationError("At least one item is required to checkout");
    }

    let user = null;
    if (dto.userId) {
      user = await usersRepository.getById(dto.userId);
    }
    if (!user && dto.customerPhone) {
      const cleanPhone = normalizePhone(dto.customerPhone);
      if (cleanPhone) {
        user = await usersRepository.getByPhone(cleanPhone);
        if (!user) {
          const authRes = await authService.login({
            phone: cleanPhone,
            name: dto.customerName || "Student",
            signupSource: "DIRECT_WEB",
            source: "DIRECT_WEB",
            metadata: {
              email: dto.customerEmail,
              ...(dto.metadata || {}),
            },
          });
          user = authRes.user;
        }
      }
    }

    if (!user) {
      throw new ValidationError("User authentication or customer mobile number is required to create an order");
    }

    const customerName = dto.customerName || user.name || "Student";
    const userMeta = (typeof user.metadata === "object" && user.metadata !== null)
      ? (user.metadata as Record<string, any>)
      : {};
    const customerEmail = dto.customerEmail || user.email || userMeta.email || "";
    const customerPhone = dto.customerPhone || user.phone || "";

    // 1. Resolve pricing for every item dynamically
    const resolvedItems: Array<{
      itemType: ItemType;
      itemId: string;
      itemTitle: string;
      quantity: number;
      unitPricePaise: number;
      totalPricePaise: number;
      metadata: Record<string, any>;
    }> = [];

    const studentCollegeId = await collegePricingService.getStudentCollegeId(user.id);
    let hasCollegePricingOverride = false;
    let calculatedTotalPaise = 0;

    for (const item of dto.items) {
      const qty = item.quantity && item.quantity > 0 ? item.quantity : 1;
      const priceInfo = await pricingService.resolveItemPrice(item.itemType, item.itemId);

      // Check for duplicate active enrollment
      const existingEnrollment = await enrollmentsRepository.getActiveByUserAndItem(
        user.id,
        item.itemType,
        item.itemId
      );
      if (existingEnrollment) {
        throw new ConflictError(`You are already actively enrolled in: ${priceInfo.title}`);
      }

      // Server-side college-specific pricing override (never trust client price)
      let effectiveUnitPricePaise = priceInfo.pricePaise;
      let overrideMeta: Record<string, any> = {};
      const resolvedCollegeId = studentCollegeId || (dto.metadata?.collegeId ? String(dto.metadata.collegeId) : null);
      let resolvedCollegeName = dto.metadata?.collegeName ? String(dto.metadata.collegeName) : null;
      let resolvedCollegeSlug: string | null = null;
      if (resolvedCollegeId && !resolvedCollegeName) {
        const colRes = await pool.query<{ name: string; slug: string | null }>(
          `SELECT name, slug FROM public.colleges WHERE id = $1 LIMIT 1`,
          [resolvedCollegeId]
        );
        resolvedCollegeName = colRes.rows[0]?.name || null;
        resolvedCollegeSlug = colRes.rows[0]?.slug || null;
      }
      const partnerCollege = getSubsidizedPartnerCollege({
        collegeId: resolvedCollegeId,
        collegeName: resolvedCollegeName,
        collegeSlug: resolvedCollegeSlug,
      });

      if (item.itemType === "PATHWAY" && resolvedCollegeId) {
        const override = await collegePricingService.resolveEffectivePrice({
          collegeId: resolvedCollegeId,
          itemId: item.itemId,
        });
        if (override) {
          effectiveUnitPricePaise = override.pricePaise;
          hasCollegePricingOverride = true;
          overrideMeta = {
            collegePricingOverrideId: override.id,
            collegePricingLabel: override.label,
            collegePricingCollegeId: override.collegeId,
            originalPricePaise: priceInfo.pricePaise,
            gstInclusiveBasePaise: override.basePaise,
            gstInclusiveTaxPaise: override.gstPaise,
          };
        }
      }

      if (partnerCollege && !hasCollegePricingOverride && item.itemType === "PATHWAY") {
        const partnerLabel = getPartnerCollegeLabel(partnerCollege);
        // Verify partner access code via metadata or saved partner college registration
        let partnerAuthorized = verifyPartnerCollegeCode(
          partnerCollege,
          dto.metadata?.collegeAccessCode
        );
        if (!partnerAuthorized) {
          const regCheck = await pool.query<{ college_id: string | null; college_name: string | null }>(
            `SELECT college_id, college_name FROM public.internship_registrations
             WHERE user_id = $1
             LIMIT 1`,
            [user.id]
          );
          const reg = regCheck.rows[0];
          if (reg) {
            partnerAuthorized =
              getSubsidizedPartnerCollege({
                collegeId: reg.college_id,
                collegeName: reg.college_name,
              }) === partnerCollege;
          }
        }
        if (!partnerAuthorized) {
          throw new ValidationError(
            `${partnerLabel} access code is required for subsidized ₹800 enrollment.`
          );
        }

        effectiveUnitPricePaise = 80000;
        hasCollegePricingOverride = true;
        overrideMeta = {
          collegePricingLabel: `${partnerLabel} Subsidized Fee (₹188 borne by college/organization)`,
          collegePricingCollegeId:
            resolvedCollegeId ||
            (partnerCollege === "kotshera" ? "clg_1788090533427_4l5ig" : "dsr-gdc-dharampur-mandi"),
          originalPricePaise: priceInfo.pricePaise,
          subsidizedPaise: Math.max(0, priceInfo.pricePaise - 80000),
          gstInclusiveBasePaise: 67797,
          gstInclusiveTaxPaise: 12203,
        };
      }

      // Staging-only Rs 11 test fee for subsidized partner live Razorpay verification
      if (
        partnerCollege &&
        item.itemType === "PATHWAY" &&
        String(process.env.ALLOW_MOCK_OTP || "").toLowerCase() === "true"
      ) {
        const partnerLabel = getPartnerCollegeLabel(partnerCollege);
        effectiveUnitPricePaise = 1100;
        hasCollegePricingOverride = true;
        overrideMeta = {
          ...overrideMeta,
          collegePricingLabel: `${partnerLabel} Staging Test Fee (₹11)`,
          gstInclusiveBasePaise: 932,
          gstInclusiveTaxPaise: 168,
        };
      }

      const lineTotal = effectiveUnitPricePaise * qty;
      calculatedTotalPaise += lineTotal;

      resolvedItems.push({
        itemType: item.itemType,
        itemId: item.itemId,
        itemTitle: priceInfo.title,
        quantity: qty,
        unitPricePaise: effectiveUnitPricePaise,
        totalPricePaise: lineTotal,
        metadata: { ...(item.metadata || {}), ...overrideMeta },
      });
    }

    // 2. Evaluate Coupon if provided (strictly NO stacking with college partner pricing)
    let discountAmountPaise = 0;
    let validatedCouponCode: string | null = null;

    if (dto.couponCode && dto.couponCode.trim()) {
      if (hasCollegePricingOverride) {
        throw new ValidationError(
          "Promo codes cannot be combined with special college partner pricing."
        );
      }
      const couponEval = await pricingService.evaluateCoupon(
        dto.couponCode.trim(),
        resolvedItems.map((ri) => ({
          itemType: ri.itemType,
          itemId: ri.itemId,
          pricePaise: ri.totalPricePaise,
        })),
        calculatedTotalPaise
      );

      if (couponEval.valid && couponEval.discountAmountPaise > 0) {
        discountAmountPaise = couponEval.discountAmountPaise;
        validatedCouponCode = dto.couponCode.trim().toUpperCase();
      } else if (couponEval.message) {
        throw new ValidationError(couponEval.message);
      }
    }

    const finalAmountPaise = Math.max(0, calculatedTotalPaise - discountAmountPaise);

    // 3. Generate Order Number & Razorpay Order ID
    const dateStr = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    const randomHex = crypto.randomBytes(3).toString("hex").toUpperCase();
    const orderNumber = `ORD-${dateStr}-${randomHex}`;

    const checkoutCollegeId = studentCollegeId || (dto.metadata?.collegeId ? String(dto.metadata.collegeId) : null);
    let checkoutCollegeName = dto.metadata?.collegeName ? String(dto.metadata.collegeName) : null;
    if (checkoutCollegeId && !checkoutCollegeName) {
      const colRes = await pool.query<{ name: string }>(
        `SELECT name FROM public.colleges WHERE id = $1 LIMIT 1`,
        [checkoutCollegeId]
      );
      checkoutCollegeName = colRes.rows[0]?.name || null;
    }
    const partnerCheckout = Boolean(
      getSubsidizedPartnerCollege({
        collegeId: checkoutCollegeId,
        collegeName: checkoutCollegeName,
      })
    );
    const kotsheraCreds = partnerCheckout ? getKotsheraRazorpayCredentials() : null;

    let razorpayOrderId = `order_${crypto.randomBytes(8).toString("hex")}`;
    let activeKeyId = razorpayService.getKeyId(kotsheraCreds);
    if (finalAmountPaise > 0) {
      try {
        const rzpOrder = await razorpayService.createOrder({
          amountPaise: finalAmountPaise,
          currency: "INR",
          receipt: orderNumber,
          credentials: kotsheraCreds,
          notes: {
            orderNumber,
            userId: user.id,
            customerPhone,
            itemCount: resolvedItems.length,
            ...(kotsheraCreds ? { razorpayAccount: "KOTSHERA" } : {}),
          },
        });
        razorpayOrderId = rzpOrder.id;
        activeKeyId = rzpOrder.keyId;
      } catch (rzpErr: any) {
        console.error("[OrdersService] Razorpay order creation failed:", rzpErr);
        throw new ValidationError(`Payment gateway error: ${rzpErr.message || "Failed to initialize order with Razorpay"}`);
      }
    }

    // 4. Save Order and Order Items atomically in DB
    const createdOrder = await ordersRepository.create(
      {
        orderNumber,
        userId: user.id,
        customerName,
        customerEmail,
        customerPhone,
        subtotalPaise: calculatedTotalPaise,
        discountPaise: discountAmountPaise,
        totalPaise: finalAmountPaise,
        currency: "INR",
        status: "PENDING",
        couponCode: validatedCouponCode || undefined,
        razorpayOrderId,
        notes: dto.notes || null,
        metadata: {
          ...(dto.metadata || {}),
          ...(kotsheraCreds ? { razorpayAccount: "KOTSHERA" } : {}),
        },
      },
      resolvedItems
    );

    // Also create the initial payment tracking record
    await paymentsRepository.create({
      userId: user.id,
      orderId: createdOrder.id,
      itemType: resolvedItems[0]?.itemType,
      itemId: resolvedItems[0]?.itemId,
      pathwayId: resolvedItems[0]?.itemType === "PATHWAY" ? resolvedItems[0].itemId : undefined,
      amountPaise: finalAmountPaise,
      currency: "INR",
      status: "CREATED",
      provider: "RAZORPAY",
      providerOrderId: razorpayOrderId,
    });

    return {
      order: createdOrder,
      checkout: {
        orderId: createdOrder.id,
        orderNumber: createdOrder.orderNumber || orderNumber,
        razorpayOrderId,
        amountPaise: finalAmountPaise,
        currency: "INR",
        customerName,
        customerEmail,
        customerPhone,
        keyId: activeKeyId,
      },
    };
  },

  /**
   * List orders with filtering (Admin sees all; users see only their own)
   */
  async listOrders(
    filters: ListOrdersFilter,
    user?: { id: string; role: string }
  ) {
    if (!user) return { items: [], total: 0, metrics: { totalRevenuePaise: 0, paidOrdersCount: 0, pendingOrdersCount: 0, totalOrdersCount: 0 } };

    const queryFilters: ListOrdersFilter = { ...filters };
    if (user.role !== "ADMIN" && user.role !== "SUPER_ADMIN") {
      queryFilters.userId = user.id;
    } else {
      // For Admin, auto-reconcile so captured gateway payments reflect immediately in orders and revenue
      await ordersRepository.reconcileSuccessfulPayments();
    }

    // Auto-sync any active enrollments lacking orders for this user so they immediately appear in their order history
    if (queryFilters.userId) {
      await enrollmentsService.syncOrphanedEnrollments(queryFilters.userId);
    }

    return ordersRepository.list(queryFilters);
  },

  /**
   * Get single order by ID with access control
   */
  async getOrderById(id: string, user?: { id: string; role: string }) {
    const order = await ordersRepository.getById(id);
    if (!order) throw new NotFoundError("Order not found");

    if (user && user.role !== "ADMIN" && user.role !== "SUPER_ADMIN" && order.userId !== user.id) {
      throw new NotFoundError("Order not found");
    }

    return order;
  },

  /**
   * Admin Manual Payment Confirmation (e.g. Offline UPI / Cash / Free Scholarship grant)
   */
  async confirmManualPayment(
    orderId: string,
    adminUser: { id: string; name: string },
    notes?: string
  ) {
    return this.updateOrderStatus(orderId, "PAID", adminUser, notes);
  },

  /**
   * Admin Update Order Status (Supports PAID ⇄ PENDING toggles with access grant/revocation)
   */
  async updateOrderStatus(
    orderId: string,
    targetStatus: "PAID" | "PENDING",
    adminUser: { id: string; name: string },
    notes?: string
  ) {
    const order = await ordersRepository.getById(orderId);
    if (!order) throw new NotFoundError("Order not found");

    if (targetStatus === "PAID") {
      // 1. Update order status to PAID
      const updatedOrder = await ordersRepository.update(order.id, {
        status: "PAID",
        notes: notes
          ? `${order.notes ? order.notes + " | " : ""}Manual Admin Approval by ${adminUser.name}: ${notes}`
          : `${order.notes ? order.notes + " | " : ""}Manually confirmed by ${adminUser.name}`,
      });

      // 2. Record / update payment
      const existingPayment = await paymentsRepository.getByOrderId(order.id);
      if (existingPayment) {
        await paymentsRepository.update(existingPayment.id, {
          status: "SUCCESS",
          paidAt: new Date().toISOString(),
        });
      } else {
        await paymentsRepository.create({
          userId: order.userId || adminUser.id,
          orderId: order.id,
          amountPaise: order.totalPaise,
          currency: order.currency,
          status: "SUCCESS",
          provider: "MANUAL_ADMIN",
          providerOrderId: `manual_${order.orderNumber || order.id}`,
          providerPaymentId: `pay_manual_${Date.now()}`,
          paidAt: new Date().toISOString(),
        });
      }

      // 3. Fulfill enrollments
      const enrollmentsCreated = [];
      if (order.userId) {
        for (const item of order.items) {
          const existing = await enrollmentsRepository.getActiveByUserAndItem(
            order.userId,
            item.itemType,
            item.itemId
          );
          if (!existing) {
            const enr = await enrollmentsRepository.create({
              userId: order.userId,
              itemType: item.itemType,
              itemId: item.itemId,
              pathwayId: item.itemType === "PATHWAY" ? item.itemId : undefined,
              source: "ADMIN_MANUAL",
              orderId: order.id,
              status: "ACTIVE",
              enrolledAt: new Date().toISOString(),
            });
            enrollmentsCreated.push(enr);
          } else {
            enrollmentsCreated.push(existing);
          }
        }

        // 4. Update user metadata so profile and workshop status show active confirmed access
        const user = await usersRepository.getById(order.userId);
        if (user) {
          const userMeta = (typeof user.metadata === "object" && user.metadata !== null)
            ? (user.metadata as Record<string, any>)
            : {};
          await usersRepository.update(user.id, {
            metadata: {
              ...userMeta,
              tokenPaid: true,
              workshopTokenPaid: true,
              lastPaymentAt: new Date().toISOString(),
              lastOrderId: order.id,
            },
          });
        }
      }

      return {
        order: updatedOrder,
        enrollments: enrollmentsCreated,
        message: "Order marked as PAID and access granted successfully",
      };
    }

    // TARGET STATUS === "PENDING" (Un-grant / Revoke)
    const updatedOrder = await ordersRepository.update(order.id, {
      status: "PENDING",
      notes: notes
        ? `${order.notes ? order.notes + " | " : ""}Reverted to PENDING by ${adminUser.name}: ${notes}`
        : `${order.notes ? order.notes + " | " : ""}Reverted to PENDING by ${adminUser.name}`,
    });

    // Update payment record to FAILED (valid payment_status enum: CREATED, PENDING, SUCCESS, FAILED, REFUNDED)
    await paymentsRepository.updateStatusByOrderId(order.id, "FAILED");

    // Revoke enrollments tied to this order (valid enrollment_status enum: PENDING, ACTIVE, CANCELLED, EXPIRED)
    await enrollmentsRepository.updateStatusByOrderId(order.id, "CANCELLED");

    // Also deactivate active user enrollments for the items in this order
    if (order.userId) {
      for (const item of order.items) {
        await enrollmentsRepository.deactivateByUserAndItem(order.userId, item.itemType, item.itemId);
      }

      // Check if user has ANY OTHER paid orders
      const remainingPaidCount = await ordersRepository.countPaidOrdersByUser(order.userId, order.id);
      if (remainingPaidCount === 0) {
        const user = await usersRepository.getById(order.userId);
        if (user) {
          const userMeta = (typeof user.metadata === "object" && user.metadata !== null)
            ? { ...(user.metadata as Record<string, any>) }
            : {};
          userMeta.tokenPaid = false;
          userMeta.workshopTokenPaid = false;
          await usersRepository.update(user.id, { metadata: userMeta });
        }
      }
    }

    return {
      order: updatedOrder,
      message: "Order marked as PENDING and student access revoked successfully",
    };
  },

  /**
   * Delete Order permanently
   */
  async deleteOrder(orderId: string, adminUser: { id: string; name: string }) {
    const order = await ordersRepository.getById(orderId);
    if (!order) throw new NotFoundError("Order not found");

    // 1. Remove/revoke enrollments
    await enrollmentsRepository.removeByOrderId(order.id);
    if (order.userId) {
      for (const item of order.items) {
        await enrollmentsRepository.deactivateByUserAndItem(order.userId, item.itemType, item.itemId);
      }

      // 2. Check remaining paid orders
      const remainingPaidCount = await ordersRepository.countPaidOrdersByUser(order.userId, order.id);
      if (remainingPaidCount === 0) {
        const user = await usersRepository.getById(order.userId);
        if (user) {
          const userMeta = (typeof user.metadata === "object" && user.metadata !== null)
            ? { ...(user.metadata as Record<string, any>) }
            : {};
          userMeta.tokenPaid = false;
          userMeta.workshopTokenPaid = false;
          await usersRepository.update(user.id, { metadata: userMeta });
        }
      }
    }

    // 3. Remove payment records
    await paymentsRepository.removeByOrderId(order.id);

    // 4. Delete order and order items
    await ordersRepository.delete(order.id);

    return {
      success: true,
      message: `Order ${order.orderNumber || order.id} deleted permanently`,
    };
  },

  /**
   * Lists all unpaid Pay Later dues for the authenticated student
   */
  async listMyDues(userId: string) {
    const res = await pool.query<{
      orderId: string;
      orderNumber: string | null;
      totalPaise: number;
      currency: string;
      dueDate: string | null;
      createdAt: string;
      itemType: string | null;
      itemId: string | null;
      itemTitle: string | null;
    }>(
      `SELECT o.id AS "orderId",
              o.order_number AS "orderNumber",
              o.total_paise AS "totalPaise",
              o.currency,
              o.due_date AS "dueDate",
              o.created_at AS "createdAt",
              oi.item_type AS "itemType",
              oi.item_id AS "itemId",
              oi.item_title AS "itemTitle"
       FROM public.orders o
       LEFT JOIN LATERAL (
         SELECT item_type, item_id, item_title
         FROM public.order_items
         WHERE order_id = o.id
         ORDER BY id ASC
         LIMIT 1
       ) oi ON true
       WHERE o.user_id = $1
         AND o.status = 'PENDING'
         AND o.is_pay_later = true
         AND o.total_paise > 0
       ORDER BY o.due_date ASC NULLS LAST, o.created_at DESC`,
      [userId]
    );
    return res.rows;
  },

  /**
   * Creates a Razorpay order for an existing PENDING Pay Later order
   */
  async payDueOrder(orderId: string, userId: string) {
    const order = await ordersRepository.getById(orderId);
    if (!order || order.userId !== userId) {
      throw new NotFoundError("Due order not found");
    }
    if (order.status === "PAID") {
      throw new ConflictError("This fee has already been paid");
    }
    if (order.status !== "PENDING" || !order.isPayLater || Number(order.totalPaise) <= 0) {
      throw new ValidationError("This order is not eligible for Pay Now settlement");
    }

    const user = await usersRepository.getById(userId);
    const customerName = order.customerName || user?.name || "Student";
    const customerEmail = order.customerEmail || (user as any)?.email || "student@unisole.org";
    const customerPhone = order.customerPhone || user?.phone || "";
    const orderNumber = order.orderNumber || `ORD-${order.id}`;

    const orderMeta = (order.metadata || {}) as Record<string, any>;
    const isKotsheraOrder =
      orderMeta.razorpayAccount === "KOTSHERA" ||
      Boolean(
        getSubsidizedPartnerCollege({
          collegeId: orderMeta.collegeId || user?.collegeId || null,
          collegeName: orderMeta.collegeName || null,
        })
      );
    const retryCreds = isKotsheraOrder ? getKotsheraRazorpayCredentials() : null;

    let razorpayOrderId = `order_${crypto.randomBytes(8).toString("hex")}`;
    let retryKeyId = razorpayService.getKeyId(retryCreds);
    try {
      const rzpOrder = await razorpayService.createOrder({
        amountPaise: Number(order.totalPaise),
        currency: order.currency || "INR",
        receipt: `${orderNumber}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`,
        credentials: retryCreds,
        notes: {
          orderId: order.id,
          orderNumber,
          userId,
          customerPhone,
          isPayLaterSettlement: "true",
        },
      });
      razorpayOrderId = rzpOrder.id;
      retryKeyId = rzpOrder.keyId;
    } catch (rzpErr: any) {
      console.error("[OrdersService] Razorpay due order creation failed:", rzpErr);
      throw new ValidationError(
        `Payment gateway error: ${rzpErr.message || "Failed to initialize payment with Razorpay"}`
      );
    }

    await db
      .update(orders)
      .set({ razorpayOrderId, updatedAt: new Date().toISOString() })
      .where(eq(orders.id, order.id));

    const firstItem = order.items?.[0];
    await paymentsRepository.create({
      userId,
      orderId: order.id,
      itemType: firstItem?.itemType,
      itemId: firstItem?.itemId,
      pathwayId: firstItem?.itemType === "PATHWAY" ? firstItem.itemId : undefined,
      amountPaise: Number(order.totalPaise),
      currency: order.currency || "INR",
      status: "CREATED",
      provider: "RAZORPAY",
      providerOrderId: razorpayOrderId,
    });

    return {
      order: { ...order, razorpayOrderId },
      checkout: {
        orderId: order.id,
        orderNumber,
        razorpayOrderId,
        amountPaise: Number(order.totalPaise),
        currency: order.currency || "INR",
        customerName,
        customerEmail,
        customerPhone,
        keyId: retryKeyId,
      },
    };
  },
};
