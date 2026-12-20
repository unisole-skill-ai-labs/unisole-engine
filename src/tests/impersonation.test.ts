import assert from "assert";
import jwt from "jsonwebtoken";
import { blockDuringImpersonation, JWT_SECRET } from "../middleware/auth";
import { authService } from "../services/auth.service";
import { usersRepository } from "../repositories/users.repository";

async function run() {
  // 1. Test blockDuringImpersonation middleware
  const mw = blockDuringImpersonation("Payment");

  let nextCalled = false;
  let resStatus = 0;
  let resBody: any = null;
  const mockRes: any = {
    status(code: number) {
      resStatus = code;
      return this;
    },
    json(body: any) {
      resBody = body;
      return this;
    },
  };

  // Normal user -> allowed
  mw({ user: { id: "u1", phone: "+919000000001", role: "STUDENT" } } as any, mockRes, () => {
    nextCalled = true;
  });
  assert.strictEqual(nextCalled, true, "Normal user should pass guardrail");

  // Impersonated user -> blocked 403
  nextCalled = false;
  resStatus = 0;
  resBody = null;
  mw(
    {
      user: {
        id: "u1",
        phone: "+919000000001",
        role: "STUDENT",
        isImpersonation: true,
        act: { sub: "adm1", role: "SUPER_ADMIN", name: "Root" },
      },
    } as any,
    mockRes,
    () => {
      nextCalled = true;
    }
  );
  assert.strictEqual(nextCalled, false, "Impersonated user must be blocked");
  assert.strictEqual(resStatus, 403);
  assert.strictEqual(resBody?.code, "IMPERSONATION_ACTION_BLOCKED");

  // Stub usersRepository.getById for service tests (no DB required)
  const origGetById = usersRepository.getById.bind(usersRepository);
  const fakeUsers: Record<string, any> = {
    stu_1: {
      id: "stu_1",
      phone: "+919876543210",
      role: "STUDENT",
      name: "Rahul Kumar",
      isActive: true,
      metadata: {},
    },
    sup_2: {
      id: "sup_2",
      phone: "+919876543211",
      role: "SUPER_ADMIN",
      name: "Other Super",
      isActive: true,
      metadata: {},
    },
    adm_2: {
      id: "adm_2",
      phone: "+919876543212",
      role: "ADMIN",
      name: "Other Admin",
      isActive: true,
      metadata: {},
    },
  };
  (usersRepository as any).getById = async (id: string) => fakeUsers[id] || null;

  try {
    // 2. Nested impersonation blocked
    await assert.rejects(
      () =>
        authService.impersonateUser(
          { id: "stu_1", role: "STUDENT", isImpersonation: true, act: { sub: "sup_1", role: "SUPER_ADMIN" } },
          "stu_1"
        ),
      /already impersonating/i
    );

    // 3. Non-admin blocked
    await assert.rejects(
      () => authService.impersonateUser({ id: "stu_9", role: "STUDENT" }, "stu_1"),
      /Only admins/i
    );

    // 4. Self-impersonation blocked
    await assert.rejects(
      () => authService.impersonateUser({ id: "stu_1", role: "SUPER_ADMIN" }, "stu_1"),
      /own account/i
    );

    // 5. Cannot impersonate SUPER_ADMIN
    await assert.rejects(
      () => authService.impersonateUser({ id: "sup_1", role: "SUPER_ADMIN" }, "sup_2"),
      /SUPER_ADMIN/i
    );

    // 6. ADMIN cannot impersonate another ADMIN
    await assert.rejects(
      () => authService.impersonateUser({ id: "adm_1", role: "ADMIN" }, "adm_2"),
      /another ADMIN/i
    );

    // 7. Valid SUPER_ADMIN -> STUDENT impersonation
    const result = await authService.impersonateUser(
      { id: "sup_1", role: "SUPER_ADMIN", name: "Divyank" },
      "stu_1",
      "127.0.0.1"
    );

    assert.strictEqual(result.isImpersonation, true);
    assert.strictEqual((result as any).refreshToken, undefined, "Must NOT issue refreshToken");
    assert.strictEqual(result.expiresIn, 3600);
    assert.deepStrictEqual(result.act, { sub: "sup_1", role: "SUPER_ADMIN", name: "Divyank" });

    const decoded = jwt.verify(result.accessToken, JWT_SECRET) as any;
    assert.strictEqual(decoded.sub, "stu_1");
    assert.strictEqual(decoded.id, "stu_1");
    assert.strictEqual(decoded.role, "STUDENT");
    assert.strictEqual(decoded.isImpersonation, true);
    assert.strictEqual(decoded.act.sub, "sup_1");
    assert.strictEqual(decoded.act.role, "SUPER_ADMIN");
    assert.ok(decoded.exp - decoded.iat <= 3600, "TTL must be <= 60 minutes");

    console.log("ALL IMPERSONATION TESTS PASSED!");
  } finally {
    (usersRepository as any).getById = origGetById;
  }
}

run().catch((err) => {
  console.error("Impersonation test failed:", err);
  process.exit(1);
});
