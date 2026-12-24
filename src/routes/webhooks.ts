import { Request, Response, Router } from "express";
import { paymentsController } from "../controllers/payments.controller";

export const webhooksRouter: Router = Router();

webhooksRouter.post("/razorpay", paymentsController.webhook);

// Meta / Fast2SMS webhook verification handshake (optional)
webhooksRouter.get("/whatsapp", (req: Request, res: Response) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];
  const expectedToken = (process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN || "").trim();

  if (mode === "subscribe" && challenge) {
    if (!expectedToken || token === expectedToken) {
      return res.status(200).send(String(challenge));
    }
    return res.status(403).send("Forbidden");
  }

  return res.status(200).json({ ok: true, service: "unisole-whatsapp-webhook" });
});

// Incoming WhatsApp events from Fast2SMS (META DIRECT or Standard Webhook)
webhooksRouter.post("/whatsapp", (req: Request, res: Response) => {
  const payload = req.body;
  const entry = payload?.entry?.[0];
  const change = entry?.changes?.[0]?.value;

  const messages = Array.isArray(change?.messages) ? change.messages : [];
  const statuses = Array.isArray(change?.statuses) ? change.statuses : [];

  if (messages.length > 0) {
    for (const msg of messages) {
      const from = msg?.from || "unknown";
      const type = msg?.type || "unknown";
      const text =
        msg?.text?.body ||
        msg?.button?.text ||
        msg?.interactive?.button_reply?.title ||
        msg?.interactive?.list_reply?.title ||
        "";
      console.log(`[WHATSAPP_WEBHOOK][INCOMING] from=${from} type=${type} text=${JSON.stringify(text)}`);
    }
  } else if (statuses.length > 0) {
    for (const st of statuses) {
      console.log(
        `[WHATSAPP_WEBHOOK][STATUS] to=${st?.recipient_id || "unknown"} status=${st?.status || "unknown"} id=${st?.id || ""}`
      );
    }
  } else {
    console.log("[WHATSAPP_WEBHOOK][RAW]", JSON.stringify(payload).slice(0, 1000));
  }

  return res.status(200).json({ ok: true });
});
