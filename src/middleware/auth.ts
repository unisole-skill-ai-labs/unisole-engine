import { NextFunction, Request, Response } from "express";
import jwt from "jsonwebtoken";
import { pool } from "../db";

export interface ImpersonationActor {
  sub: string;
  role: string;
  name?: string | null;
}

export interface CustomRequest extends Request {
  user?: {
    id: string;
    sub?: string;
    phone: string;
    role: string;
    name?: string;
    username?: string | null;
    designation?: string | null;
    departmentId?: string | null;
    permissions?: string[];
    isImpersonation?: boolean;
    act?: ImpersonationActor;
  };
}

const JWT_SECRET = process.env.JWT_SECRET || "unisole-secret-key";
const JWT_REFRESH_SECRET =
  process.env.JWT_REFRESH_SECRET || "unisole-refresh-secret-key";

export async function authMiddleware(
  req: CustomRequest,
  res: Response,
  next: NextFunction
): Promise<void> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    res.status(401).json({ error: "Unauthorized: Missing or invalid token" });
    return;
  }

  const token = authHeader.split(" ")[1];
  try {
    const decoded = jwt.verify(token, JWT_SECRET) as {
      id: string;
      sub?: string;
      phone: string;
      role: string;
      scope?: string;
      iat?: number;
      roles?: string[];
      metadata?: any;
      name?: string;
      username?: string | null;
      designation?: string | null;
      departmentId?: string | null;
      permissions?: string[];
      isImpersonation?: boolean;
      act?: ImpersonationActor;
    };
    if (decoded.scope === "video:upload" || decoded.scope === "video:play") {
      res.status(401).json({ error: "Unauthorized: Scoped video token cannot access general API" });
      return;
    }
    if (decoded.id) {
      const checkRes = await pool.query(
        `SELECT is_active, password_updated_at FROM users WHERE id = $1 LIMIT 1`,
        [decoded.id]
      );
      const row = checkRes.rows[0];
      if (!row || row.is_active === false) {
        res.status(401).json({ error: "Unauthorized: Account is inactive or not found" });
        return;
      }
      if (row.password_updated_at && decoded.iat) {
        const updatedSec = Math.floor(new Date(row.password_updated_at).getTime() / 1000);
        if (decoded.iat < updatedSec) {
          res.status(401).json({ error: "Unauthorized: Session expired due to password change" });
          return;
        }
      }
    }
    req.user = decoded;
    next();
  } catch {
    res.status(401).json({ error: "Unauthorized: Token expired or invalid" });
  }
}

export function optionalAuthMiddleware(
  req: CustomRequest,
  _res: Response,
  next: NextFunction
): void {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const token = authHeader.split(" ")[1];
    try {
      const decoded = jwt.verify(token, JWT_SECRET) as {
        id: string;
        phone: string;
        role: string;
        roles?: string[];
        metadata?: any;
        name?: string;
        username?: string | null;
        designation?: string | null;
        departmentId?: string | null;
        permissions?: string[];
      };
      req.user = decoded;
    } catch {
      // Ignore error for optional auth
    }
  }
  next();
}

export function requireRole(roles: string[]) {
  return (req: CustomRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }

    const userPrimaryRole = req.user.role;
    const userSecondaryRoles: string[] = Array.isArray((req.user as any).roles)
      ? (req.user as any).roles
      : Array.isArray((req.user as any).metadata?.roles)
      ? (req.user as any).metadata.roles
      : [];
    const allUserRoles = [userPrimaryRole, ...userSecondaryRoles];

    // SUPER_ADMIN and ADMIN always have global operational access across all features
    if (allUserRoles.includes("SUPER_ADMIN") || allUserRoles.includes("ADMIN")) {
      next();
      return;
    }

    const hasMatchingRole = roles.some((r) => allUserRoles.includes(r));

    if (!hasMatchingRole) {
      res.status(403).json({ error: "Forbidden: Insufficient permissions" });
      return;
    }
    next();
  };
}

export function requirePermission(permission: string) {
  return (req: CustomRequest, res: Response, next: NextFunction): void => {
    if (!req.user) {
      res.status(401).json({ error: "Unauthorized" });
      return;
    }
    // SUPER_ADMIN has full permissions everywhere
    if (req.user.role === "SUPER_ADMIN") {
      next();
      return;
    }
    // ADMIN has operational access unless specific super_admin capability is needed
    if (req.user.role === "ADMIN" && !permission.startsWith("super_admin:")) {
      next();
      return;
    }
    const userPerms = req.user.permissions || [];
    if (userPerms.includes(permission) || userPerms.includes("*")) {
      next();
      return;
    }
    res.status(403).json({ error: `Forbidden: Missing required permission (${permission})` });
  };
}

export function blockDuringImpersonation(actionLabel = "This action") {
  return (req: CustomRequest, res: Response, next: NextFunction): void => {
    if (req.user?.isImpersonation || req.user?.act) {
      res.status(403).json({
        error: `${actionLabel} is disabled during impersonation.`,
        code: "IMPERSONATION_ACTION_BLOCKED",
      });
      return;
    }
    next();
  };
}

export { JWT_SECRET, JWT_REFRESH_SECRET };

