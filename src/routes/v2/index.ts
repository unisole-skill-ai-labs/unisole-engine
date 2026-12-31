import { Router } from "express";
import { authMiddleware } from "../../middleware/auth";
import { v2BatchesRouter } from "./batches";
import { v2CommsRouter } from "./comms";
import { v2MentorsRouter } from "./mentors";
import { v2OperationsRouter } from "./operations";
import { v2StudentRouter } from "./student";

export const v2Router: Router = Router();

v2Router.get("/health", (_req, res) => {
  res.json({ status: "ok", apiVersion: "v2" });
});

v2Router.use(authMiddleware);
v2Router.use("/mentors", v2MentorsRouter);
v2Router.use("/batches", v2BatchesRouter);
v2Router.use("/batches/:batchId", v2OperationsRouter);
v2Router.use("/batches/:batchId", v2CommsRouter);
v2Router.use("/student", v2StudentRouter);
