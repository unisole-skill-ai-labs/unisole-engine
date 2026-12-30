import assert from "assert";
import { formsService } from "../services/forms.service";
import { formsRepository } from "../repositories/forms.repository";
import { authService } from "../services/auth.service";
import { usersRepository } from "../repositories/users.repository";
import { db } from "../db";
import { ConflictError, NotFoundError, ValidationError } from "../errors";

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
  const origGetBySlug = formsRepository.getBySlug;
  const origCreate = formsRepository.create;
  const origUpdate = formsRepository.update;
  const origDeleteBySlug = formsRepository.deleteBySlug;
  const origSaveResponse = formsRepository.saveResponse;
  const origListResponses = formsRepository.listResponses;
  const origAuthLogin = authService.login;
  const origUsersUpdate = usersRepository.update;
  const origDbSelect = db.select;
  const origDbInsert = db.insert;

  const formsMap = new Map<string, any>();
  const responsesList: any[] = [];

  try {
    (formsRepository as any).getBySlug = async (slug: string) => formsMap.get(slug) || null;
    (formsRepository as any).create = async (data: any) => {
      formsMap.set(data.slug, data);
      return data;
    };
    (formsRepository as any).update = async (slug: string, data: any) => {
      const existing = formsMap.get(slug);
      if (!existing) return null;
      const updated = { ...existing, ...data, updatedAt: new Date().toISOString() };
      formsMap.set(slug, updated);
      return updated;
    };
    (formsRepository as any).deleteBySlug = async (slug: string) => {
      return formsMap.delete(slug);
    };
    (formsRepository as any).saveResponse = async (data: any) => {
      const row = { ...data, createdAt: new Date().toISOString() };
      responsesList.push(row);
      return row;
    };
    (formsRepository as any).listResponses = async (formId: string) => {
      const items = responsesList.filter((r) => r.formId === formId);
      return { items, total: items.length, limit: 100, offset: 0 };
    };
    (authService as any).login = async () => ({
      token: "tok_test",
      user: { id: "usr_form_1", signupSource: "SURVEY" },
    });
    (usersRepository as any).update = async () => null;
    (db as any).select = () => ({
      from: () => ({
        where: () => ({
          limit: async () => [],
        }),
      }),
    });
    (db as any).insert = () => ({
      values: () => ({
        returning: async () => [{ id: "lead_1" }],
      }),
    });

    // 1. Validation & Create Form
    await expectReject(
      () => formsService.createForm({ title: "A" }),
      ValidationError,
      "title too short"
    );

    const createdRes = await formsService.createForm({
      title: "Campus AI Feedback",
      slug: "campus-ai-feedback",
      description: "Tell us what you want to learn",
      schema: {
        version: 1,
        questions: [
          { id: "sec_1", title: "Personal Info", type: "section", required: true },
          { id: "full_name", title: "Full Name", type: "short_text", required: true },
          { id: "topics", title: "Preferred Topics", type: "multi-select", required: true, options: ["GenAI", "Cloud"] },
          { id: "rating", title: "Rating", type: "rating", required: false },
        ],
      },
    });
    assert.strictEqual(createdRes.success, true);
    assert.strictEqual(createdRes.data.slug, "campus-ai-feedback");

    await expectReject(
      () => formsService.createForm({ title: "Duplicate", slug: "campus-ai-feedback" }),
      ConflictError,
      "duplicate custom slug"
    );

    // 2. Public get & submit validation
    const pubForm = await formsService.getPublicForm("campus-ai-feedback");
    assert.strictEqual(pubForm.data.title, "Campus AI Feedback");

    await expectReject(
      () => formsService.submitForm("campus-ai-feedback", { answers: { full_name: "Asha" } }),
      ValidationError,
      "missing required multi-select question"
    );

    // 3. Valid public submit
    const submitRes = await formsService.submitForm("campus-ai-feedback", {
      answers: {
        full_name: "asha devi",
        phone: "9876543210",
        topics: ["GenAI", "Cloud"],
        rating: 5,
      },
    });
    assert.strictEqual(submitRes.success, true);
    assert.ok(submitRes.responseId);
    assert.strictEqual(responsesList.length, 1);
    assert.strictEqual(responsesList[0].name, "Asha Devi");

    // 4. CSV Export includes question labels, excludes section headers, and formats array answers
    const csv = await formsService.exportCsv("campus-ai-feedback");
    assert.ok(!csv.includes("Personal Info"), "section header must not appear in CSV export");
    assert.ok(csv.includes("Full Name,Preferred Topics,Rating"));
    assert.ok(csv.includes('"GenAI; Cloud"'));

    // 5. Inactive form blocks public access
    await formsService.updateForm("campus-ai-feedback", { isActive: false });
    await expectReject(
      () => formsService.getPublicForm("campus-ai-feedback"),
      NotFoundError,
      "inactive form hidden from public"
    );

    // 6. Delete form
    const delRes = await formsService.deleteForm("campus-ai-feedback");
    assert.strictEqual(delRes.success, true);
    await expectReject(
      () => formsService.deleteForm("campus-ai-feedback"),
      NotFoundError,
      "delete missing form"
    );

    console.log("ALL IN-HOUSE FORMS TESTS PASSED!");
  } finally {
    (formsRepository as any).getBySlug = origGetBySlug;
    (formsRepository as any).create = origCreate;
    (formsRepository as any).update = origUpdate;
    (formsRepository as any).deleteBySlug = origDeleteBySlug;
    (formsRepository as any).saveResponse = origSaveResponse;
    (formsRepository as any).listResponses = origListResponses;
    (authService as any).login = origAuthLogin;
    (usersRepository as any).update = origUsersUpdate;
    (db as any).select = origDbSelect;
    (db as any).insert = origDbInsert;
  }
}

run().catch((err) => {
  console.error("Test failed:", err);
  process.exit(1);
});
