import assert from "assert";
import { v2Router } from "../routes/v2";
import { v2BatchesRouter } from "../routes/v2/batches";
import { v2CommsRouter } from "../routes/v2/comms";
import { v2MentorsRouter } from "../routes/v2/mentors";
import { v2OperationsRouter } from "../routes/v2/operations";
import { v2StudentRouter } from "../routes/v2/student";

function collectRoutePaths(router: any): Array<{ method: string; path: string }> {
  const routes: Array<{ method: string; path: string }> = [];
  for (const layer of router.stack || []) {
    if (layer.route?.path) {
      for (const method of Object.keys(layer.route.methods || {})) {
        routes.push({ method: method.toUpperCase(), path: layer.route.path });
      }
    }
  }
  return routes;
}

function run() {
  assert.ok(v2Router, "v2Router must be defined");

  const mentorRoutes = collectRoutePaths(v2MentorsRouter);
  assert.ok(mentorRoutes.some((r) => r.method === "GET" && r.path === "/"));
  assert.ok(mentorRoutes.some((r) => r.method === "POST" && r.path === "/:mentorId/assign-batch"));
  assert.ok(mentorRoutes.some((r) => r.method === "POST" && r.path === "/:mentorId/transfer-batch"));

  const batchRoutes = collectRoutePaths(v2BatchesRouter);
  assert.ok(batchRoutes.some((r) => r.method === "GET" && r.path === "/"));
  assert.ok(batchRoutes.some((r) => r.method === "GET" && r.path === "/:batchId/students"));

  const opRoutes = collectRoutePaths(v2OperationsRouter);
  assert.ok(opRoutes.some((r) => r.method === "GET" && r.path === "/lectures"));
  assert.ok(opRoutes.some((r) => r.method === "GET" && r.path === "/logbooks"));
  assert.ok(opRoutes.some((r) => r.method === "PATCH" && r.path === "/submissions/:submissionId/review"));

  const commsRoutes = collectRoutePaths(v2CommsRouter);
  assert.ok(commsRoutes.some((r) => r.method === "GET" && r.path === "/inbox"));
  assert.ok(commsRoutes.some((r) => r.method === "POST" && r.path === "/broadcasts"));

  const studentRoutes = collectRoutePaths(v2StudentRouter);
  assert.ok(studentRoutes.some((r) => r.method === "GET" && r.path === "/dashboard"));
  assert.ok(studentRoutes.some((r) => r.method === "POST" && r.path === "/logbook"));
  assert.ok(studentRoutes.some((r) => r.method === "POST" && r.path === "/chat"));

  console.log("ALL V2 CONTRACT ROUTE TESTS PASSED!");
}

run();

