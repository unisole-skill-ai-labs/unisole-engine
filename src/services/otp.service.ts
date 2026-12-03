/**
 * OTP Service — DB-backed OTP generation, plaintext storage, and verification.
 *
 * Flow:
 * 1. Engine generates the real OTP code.
 * 2. Real OTP code is stored directly in `otp_verifications` DB table.
 * 3. Handoff to `otpDeliveryService` to dispatch via configured external provider (Mock, Webhook, Fast2SMS, Twilio, etc.).
 * 4. Verification compares user input directly against the DB record with rate limiting.
 */

import { otpRepository } from "../repositories/otp.repository";
import { normalizePhone } from "../helpers/formatters";
import { otpDeliveryService } from "./otp-delivery.service";

const OTP_EXPIRY_MINUTES = 10;
const DEFAULT_OTP = process.env.DEFAULT_OTP || "1234";

function isDevMockOtpEnabled(): boolean {
  return process.env.NODE_ENV !== "production" && process.env.ALLOW_MOCK_OTP === "true";
}

export const otpService = {
  /**
   * Generates real OTP, stores real OTP in DB table, and dispatches via delivery provider.
   */
  async sendOtp(
    rawPhone: string,
    channel: "SMS" | "WHATSAPP" = "SMS"
  ): Promise<{
    success: boolean;
    code?: string;
    message: string;
    dummyOtp?: string;
    provider?: string;
  }> {
    const phone = normalizePhone(rawPhone);
    if (!phone) {
      throw new Error("Invalid mobile number. Please enter a valid 10-digit number.");
    }

    const isProd = process.env.NODE_ENV === "production";
    const devMockOtp = isDevMockOtpEnabled();
    const hasFast2sms = !!process.env.FAST2SMS_API_KEY;
    const isMock =
      devMockOtp ||
      (!isProd &&
        !hasFast2sms &&
        (!process.env.OTP_PROVIDER ||
          process.env.OTP_PROVIDER.toUpperCase() === "MOCK"));

    // Generate real 4-digit numeric verification code (or 0000/DEFAULT_OTP in mock mode)
    const otp = devMockOtp
      ? "0000"
      : isMock
      ? DEFAULT_OTP
      : Math.floor(1000 + Math.random() * 9000).toString();

    const expiresAt = new Date(
      Date.now() + OTP_EXPIRY_MINUTES * 60 * 1000
    ).toISOString();

    // Invalidate any previously generated pending OTPs for this phone
    await otpRepository.invalidateAllPending(phone);

    // Store real OTP directly in PostgreSQL database table
    const created = await otpRepository.create({
      phone,
      otp,
      channel,
      status: "PENDING",
      attempts: 0,
      maxAttempts: 5,
      expiresAt,
    });

    // Skip external SMS/WhatsApp provider when DEV-ONLY ALLOW_MOCK_OTP is enabled
    if (devMockOtp) {
      return {
        success: true,
        message: `Verification code dispatched to ${phone}`,
        dummyOtp: "0000",
        provider: "MOCK",
      };
    }

    // Delegate delivery to external provider (or Mock provider)
    const deliveryResult = await otpDeliveryService.deliver({
      phone,
      otp,
      channel,
    });

    if (!deliveryResult.success) {
      await otpRepository.markFailed(created.id);
      console.error(
        `[OTP] Delivery failed for phone=***${phone.slice(-4)} channel=${channel} provider=${deliveryResult.provider || "unknown"} error=${deliveryResult.error || "unknown"}`
      );
      return {
        success: false,
        code: "OTP_DELIVERY_FAILED",
        message:
          "We could not send the code right now. Try SMS or password login, or contact support.",
      };
    }

    return {
      success: true,
      message: `Verification code dispatched to ${phone}`,
      dummyOtp: isMock ? otp : undefined,
      provider: deliveryResult.provider,
    };
  },

  /**
   * Verifies submitted OTP against DB-stored real OTP record.
   */
  async verifyOtp(rawPhone: string, inputOtp: string): Promise<boolean> {
    const phone = normalizePhone(rawPhone);
    if (!phone || !inputOtp) return false;

    const trimmedInput = inputOtp.trim();

    const isProd = process.env.NODE_ENV === "production";
    const devMockOtp = isDevMockOtpEnabled();
    const hasFast2sms = !!process.env.FAST2SMS_API_KEY;
    const isMock =
      !isProd &&
      (!hasFast2sms &&
        (!process.env.OTP_PROVIDER ||
          process.env.OTP_PROVIDER.toUpperCase() === "MOCK"));

    // DEV-ONLY mock OTP (0000): strictly disabled in production
    if (devMockOtp && trimmedInput === "0000") {
      const record = await otpRepository.findLatestPendingByPhone(phone);
      if (record) {
        await otpRepository.markVerified(record.id);
      }
      return true;
    }

    // If default OTP (1234) is entered when mock mode is active (strictly disabled in production)
    if (!isProd && isMock && trimmedInput === DEFAULT_OTP) {
      const record = await otpRepository.findLatestPendingByPhone(phone);
      if (record) {
        await otpRepository.markVerified(record.id);
      }
      return true;
    }

    const record = await otpRepository.findLatestPendingByPhone(phone);
    if (!record) {
      // Idempotency check: if this exact phone + OTP was already verified within the last 2 minutes,
      // return true to gracefully handle concurrent / duplicate verify requests.
      const recent = await otpRepository.findRecentlyVerified(phone, trimmedInput);
      if (recent) {
        return true;
      }
      return false;
    }

    // Check attempt limit
    if (record.attempts >= record.maxAttempts) {
      await otpRepository.markFailed(record.id);
      return false;
    }

    // Increment attempt counter in DB
    await otpRepository.incrementAttempts(record.id);

    // Direct comparison with DB-stored real OTP
    if (record.otp !== trimmedInput) {
      if (record.attempts + 1 >= record.maxAttempts) {
        await otpRepository.markFailed(record.id);
      }
      return false;
    }

    // Mark record as verified in DB
    await otpRepository.markVerified(record.id);
    return true;
  },
};
