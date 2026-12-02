import assert from "node:assert/strict";
import { otpService } from "../services/otp.service";
import { otpDeliveryService } from "../services/otp-delivery.service";
import { otpRepository } from "../repositories/otp.repository";
import { authService } from "../services/auth.service";
import { authController } from "../controllers/auth.controller";

async function run() {
  const originalDeliver = otpDeliveryService.deliver.bind(otpDeliveryService);
  const originalInvalidate = otpRepository.invalidateAllPending.bind(otpRepository);
  const originalCreate = otpRepository.create.bind(otpRepository);
  const originalMarkFailed = otpRepository.markFailed.bind(otpRepository);
  const originalAuthSendOtp = authService.sendOtp.bind(authService);

  try {
    // 1. Unit test: otpService.sendOtp with failing provider
    const rows = new Map<string, { id: string; status: string }>();
    let seq = 0;

    (otpRepository as any).invalidateAllPending = async () => {};
    (otpRepository as any).create = async (data: any) => {
      const id = `otp_test_${++seq}`;
      const row = { id, ...data, status: "PENDING" };
      rows.set(id, row);
      return row;
    };
    (otpRepository as any).markFailed = async (id: string) => {
      const row = rows.get(id);
      if (row) row.status = "FAILED";
    };
    (otpDeliveryService as any).deliver = async () => ({
      success: false,
      provider: "fast2sms",
      error: "Provider key xyz-secret-should-never-leak rejected (401)",
    });

    const failResult = await otpService.sendOtp("9876543210", "WHATSAPP");
    assert.equal(failResult.success, false);
    assert.equal(failResult.code, "OTP_DELIVERY_FAILED");
    assert.equal(
      failResult.message,
      "We could not send the code right now. Try SMS or password login, or contact support."
    );
    assert.equal("provider" in failResult, false, "Must not leak provider in failure response");
    assert.equal("dummyOtp" in failResult, false, "Must not include dummyOtp in failure response");
    assert.equal(
      JSON.stringify(failResult).includes("xyz-secret-should-never-leak"),
      false,
      "Must not leak provider error details"
    );

    const createdRow = rows.get("otp_test_1");
    assert.ok(createdRow, "OTP row should have been created");
    assert.equal(createdRow.status, "FAILED", "Failed delivery must not leave a PENDING OTP row");

    // 2. Unit test: authController.sendOtp returns HTTP 503 on failure and 200 on success
    let capturedStatus = 0;
    let capturedBody: any = null;
    const mockRes: any = {
      status(code: number) {
        capturedStatus = code;
        return this;
      },
      json(body: any) {
        capturedBody = body;
        return this;
      },
    };

    (authService as any).sendOtp = async () => failResult;
    await authController.sendOtp({ body: { phone: "9876543210", channel: "WHATSAPP" } } as any, mockRes, () => {});
    assert.equal(capturedStatus, 503);
    assert.deepEqual(capturedBody, failResult);

    (authService as any).sendOtp = async () => ({
      success: true,
      message: "Verification code dispatched to 9876543210",
      exists: true,
    });
    await authController.sendOtp({ body: { phone: "9876543210", channel: "WHATSAPP" } } as any, mockRes, () => {});
    assert.equal(capturedStatus, 200);
    assert.equal(capturedBody.success, true);

    console.log("PASS: phase1-otp-failure.test.ts");
  } finally {
    (otpDeliveryService as any).deliver = originalDeliver;
    (otpRepository as any).invalidateAllPending = originalInvalidate;
    (otpRepository as any).create = originalCreate;
    (otpRepository as any).markFailed = originalMarkFailed;
    (authService as any).sendOtp = originalAuthSendOtp;
  }
}

run().catch((err) => {
  console.error("FAIL:", err);
  process.exit(1);
});
