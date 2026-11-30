import assert from "node:assert/strict";
import { initializeDatabase } from "../db/init";
import { db } from "../db";
import { users } from "../db/schema";

async function run() {
  const prevNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  try {
    await initializeDatabase();
    const allUsers = await db
      .select({ id: users.id, role: users.role, password: users.password })
      .from(users);
    const admins = allUsers.filter((u) => u.role === "ADMIN" || u.role === "SUPER_ADMIN");
    assert.equal(admins.length, 0, "Production init must not create default admin users");
    assert.ok(
      !allUsers.some((u) => u.password === "password"),
      'Production init must not create plaintext "password" user'
    );
    console.log("PASS: no-default-admin.test.ts (users=" + allUsers.length + ")");
  } finally {
    process.env.NODE_ENV = prevNodeEnv;
  }
}

run()
  .then(() => process.exit(0))
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
