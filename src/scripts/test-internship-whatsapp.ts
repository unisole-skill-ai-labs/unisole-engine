import assert from "assert";
import { internshipService } from "../services/internship.service";

async function run() {
  const origTemplateId = process.env.FAST2SMS_INTERNSHIP_TEMPLATE_ID;
  const origApiKey = process.env.FAST2SMS_API_KEY;
  const origDryRun = process.env.FAST2SMS_DRY_RUN;
  const origFetch = globalThis.fetch;

  const fetchedUrls: string[] = [];
  (globalThis as any).fetch = async (url: string) => {
    fetchedUrls.push(String(url));
    return {
      ok: true,
      status: 200,
      json: async () => ({ return: true, request_id: "req_123" }),
    };
  };

  try {
    // 1. Unset template ID -> no-op
    delete process.env.FAST2SMS_INTERNSHIP_TEMPLATE_ID;
    process.env.FAST2SMS_API_KEY = "key_test";
    process.env.FAST2SMS_DRY_RUN = "false";
    await internshipService.notifyInternshipWelcomeWhatsApp("+919876543210");
    assert.strictEqual(fetchedUrls.length, 0);

    // 2. Dry-run mode -> does not call Fast2SMS API
    process.env.FAST2SMS_INTERNSHIP_TEMPLATE_ID = "53720";
    process.env.FAST2SMS_DRY_RUN = "true";
    await internshipService.notifyInternshipWelcomeWhatsApp("+919876543210");
    assert.strictEqual(fetchedUrls.length, 0);

    // 3. Live mode -> calls Fast2SMS WhatsApp endpoint with 10-digit number & template 53720
    process.env.FAST2SMS_DRY_RUN = "false";
    await internshipService.notifyInternshipWelcomeWhatsApp("+919876543210");
    assert.strictEqual(fetchedUrls.length, 1);
    const parsed = new URL(fetchedUrls[0]);
    assert.strictEqual(parsed.origin + parsed.pathname, "https://www.fast2sms.com/dev/whatsapp");
    assert.strictEqual(parsed.searchParams.get("authorization"), "key_test");
    assert.strictEqual(parsed.searchParams.get("message_id"), "53720");
    assert.strictEqual(parsed.searchParams.get("numbers"), "9876543210");
    assert.strictEqual(parsed.searchParams.get("variables_values"), null);

    console.log("ALL INTERNSHIP WHATSAPP AUTO-SEND TESTS PASSED!");
  } finally {
    process.env.FAST2SMS_INTERNSHIP_TEMPLATE_ID = origTemplateId;
    process.env.FAST2SMS_API_KEY = origApiKey;
    process.env.FAST2SMS_DRY_RUN = origDryRun;
    (globalThis as any).fetch = origFetch;
  }
}

run().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
