import { Response } from "express";
import { authService } from "../services/auth.service";
import { asyncHandler } from "../middleware/async-handler";
import { CustomRequest } from "../middleware/auth";
import { getClientIp } from "../middleware/rate-limiter";

export const authController = {
  checkUser: asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await authService.checkUser(req.body);
    res.status(200).json(result);
  }),

  adminLogin: asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await authService.adminLogin(req.body);
    res.status(200).json(result);
  }),

  login: asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await authService.login(req.body);
    res.status(200).json(result);
  }),

  sendOtp: asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await authService.sendOtp(req.body);
    if (!result.success) {
      res.status(503).json(result);
      return;
    }
    res.status(200).json(result);
  }),

  verifyOtp: asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await authService.verifyOtp(req.body);
    res.status(200).json(result);
  }),

  refresh: asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await authService.refreshToken(req.body);
    res.json(result);
  }),

  me: asyncHandler(async (req: CustomRequest, res: Response) => {
    const user = await authService.me(req.user!.id);
    if (req.user?.isImpersonation || req.user?.act) {
      res.json({
        ...user,
        isImpersonation: true,
        act: req.user.act || null,
      });
      return;
    }
    res.json(user);
  }),

  createSsoCode: asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await authService.createSsoCode(req.user!.id);
    res.status(200).json(result);
  }),

  exchangeSsoCode: asyncHandler(async (req: CustomRequest, res: Response) => {
    const { code } = req.body;
    const result = await authService.exchangeSsoCode(code);
    res.status(200).json(result);
  }),

  mockDeliveryGateway: asyncHandler(async (req: CustomRequest, res: Response) => {
    if (process.env.NODE_ENV === "production") {
      res.status(404).json({ error: "Endpoint not available in production" });
      return;
    }
    const { phone, otp, channel, message } = req.body;
    console.log(`[SIMULATED EXTERNAL GATEWAY] Received OTP dispatch request:`, {
      phone,
      otp,
      channel,
      message,
    });
    res.status(200).json({
      success: true,
      status: "DELIVERED",
      gateway: "SIMULATED_EXTERNAL_SMS_GATEWAY",
      messageId: `ext_gw_${Date.now()}`,
      recipient: phone,
      deliveredAt: new Date().toISOString(),
    });
  }),

  methods: asyncHandler(async (_req: CustomRequest, res: Response) => {
    res.set("Cache-Control", "public, max-age=30");
    res.status(200).json(authService.getMethods());
  }),

  passwordLogin: asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await authService.passwordLogin(req.body, getClientIp(req));
    res.status(200).json(result);
  }),

  changePassword: asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await authService.changePassword(req.user!.id, req.body, getClientIp(req));
    res.status(200).json(result);
  }),

  impersonate: asyncHandler(async (req: CustomRequest, res: Response) => {
    const targetUserId = String(req.body?.userId || req.params?.userId || "").trim();
    const result = await authService.impersonateUser(req.user!, targetUserId, getClientIp(req));
    res.status(200).json(result);
  }),

  stopImpersonation: asyncHandler(async (req: CustomRequest, res: Response) => {
    const result = await authService.stopImpersonation(req.user!, getClientIp(req));
    res.status(200).json(result);
  }),
};
