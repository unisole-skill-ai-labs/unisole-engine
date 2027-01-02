import { Readable } from "stream";
import { Router } from "express";
import { getWorkspaceDriveReadToken } from "../services/google-workspace.service";

export const googleWorkspaceStreamRouter: Router = Router();

/**
 * Proxies a Google Drive MP4 recording directly as a native video stream with HTTP Range support
 * so the LMS V2 VideoPlayer plays it inside our own player (zero Google Drive UI, branding, or pop-out).
 */
googleWorkspaceStreamRouter.get("/:fileId", async (req, res) => {
  try {
    const fileId = String(req.params.fileId || "").trim();
    if (!/^[a-zA-Z0-9_-]{10,120}$/.test(fileId)) {
      return res.status(400).json({ error: "Invalid file ID" });
    }

    const token = await getWorkspaceDriveReadToken();
    const driveUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${token}`,
    };
    if (typeof req.headers.range === "string" && req.headers.range.trim()) {
      headers.Range = req.headers.range;
    }

    const upstream = await fetch(driveUrl, { headers });
    if (!upstream.ok && upstream.status !== 206) {
      return res.status(upstream.status).json({ error: `Upstream Drive HTTP ${upstream.status}` });
    }

    res.status(upstream.status);
    res.setHeader("Content-Type", upstream.headers.get("content-type") || "video/mp4");
    res.setHeader("Accept-Ranges", upstream.headers.get("accept-ranges") || "bytes");
    res.setHeader("Cache-Control", "private, max-age=3600");
    res.setHeader("Content-Disposition", "inline");

    const contentLength = upstream.headers.get("content-length");
    if (contentLength) res.setHeader("Content-Length", contentLength);

    const contentRange = upstream.headers.get("content-range");
    if (contentRange) res.setHeader("Content-Range", contentRange);

    if (!upstream.body) {
      return res.end();
    }

    const nodeStream = Readable.fromWeb(upstream.body as any);
    nodeStream.on("error", () => {
      if (!res.headersSent) res.status(502);
      res.end();
    });
    req.on("close", () => {
      nodeStream.destroy();
    });
    nodeStream.pipe(res);
  } catch (err: any) {
    if (!res.headersSent) {
      res.status(500).json({ error: err?.message || "Failed to stream recording" });
    } else {
      res.end();
    }
  }
});
