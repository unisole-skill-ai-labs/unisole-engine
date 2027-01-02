import fs from "fs";
import path from "path";
import { chromium } from "playwright-core";
import dotenv from "dotenv";

dotenv.config({ path: ".env.local" });
dotenv.config();

const DEFAULT_PROFILE_DIR =
  process.env.MEET_BOT_PROFILE_DIR ||
  (process.platform === "win32"
    ? "C:/secrets/gws-bot-profile"
    : path.resolve(process.cwd(), ".secrets/gws-bot-profile"));

function parseArg(prefix: string): string | undefined {
  const hit = process.argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : undefined;
}

function log(msg: string) {
  console.log(`[MEET-BOT ${new Date().toISOString()}] ${msg}`);
}

async function ensureDir(dir: string) {
  fs.mkdirSync(dir, { recursive: true });
}

async function launchBotContext(profileDir: string, headless: boolean) {
  await ensureDir(profileDir);
  return chromium.launchPersistentContext(profileDir, {
    channel: "chrome",
    headless,
    viewport: { width: 1280, height: 720 },
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--disable-blink-features=AutomationControlled",
      "--no-sandbox",
      "--autoplay-policy=no-user-gesture-required",
    ],
    ignoreDefaultArgs: ["--enable-automation"],
  });
}

async function runLoginMode(profileDir: string) {
  log(`Opening Chrome profile at ${profileDir} for ONE-TIME sign-in...`);
  log("Please sign in with your Google Workspace host account (ajay.mokta@unisole.org), then close Chrome when done.");
  const context = await launchBotContext(profileDir, false);
  const page = context.pages()[0] || (await context.newPage());
  await page.goto("https://meet.google.com/", { waitUntil: "domcontentloaded" });

  await new Promise<void>((resolve) => {
    context.on("close", () => resolve());
  });
  log("Profile closed and session saved! You can now run the Host-Trigger Bot automatically.");
}

async function tryClickButton(page: any, patterns: RegExp[], timeoutMs = 4000): Promise<boolean> {
  for (const re of patterns) {
    try {
      const btn = page.getByRole("button", { name: re }).first();
      if (await btn.isVisible({ timeout: timeoutMs })) {
        await btn.click({ timeout: timeoutMs });
        return true;
      }
    } catch {
      // try next pattern
    }
  }
  return false;
}

async function runTriggerMode(meetUrl: string, profileDir: string, staySec: number, headless: boolean) {
  if (!/^https:\/\/meet\.google\.com\//i.test(meetUrl)) {
    throw new Error(`Invalid Google Meet URL: ${meetUrl}`);
  }
  log(`Launching bot (headless=${headless}, stay=${staySec}s) for ${meetUrl}`);
  const context = await launchBotContext(profileDir, headless);
  const page = context.pages()[0] || (await context.newPage());

  try {
    await page.goto(meetUrl, { waitUntil: "domcontentloaded", timeout: 45000 });
    await page.waitForTimeout(4000);

    if (page.url().includes("accounts.google.com")) {
      throw new Error(
        `Bot profile is not signed in (${profileDir}). Run: npm run meet:bot:login`
      );
    }

    // Dismiss common pre-join dialogs ("Got it", "Continue without microphone and camera", etc.)
    await tryClickButton(page, [/got it/i, /continue without microphone/i, /dismiss/i], 2000);

    // Ensure mic & camera are turned OFF before joining
    await tryClickButton(page, [/turn off microphone/i], 1500);
    await tryClickButton(page, [/turn off camera/i], 1500);
    await page.waitForTimeout(800);

    // Join the meeting
    const joined = await tryClickButton(page, [/^join now$/i, /join now/i, /switch here/i], 10000);
    if (!joined) {
      throw new Error(
        "Could not find 'Join now' button. Check if the Meet URL is valid and the host account is signed in."
      );
    }
    log("Joined meeting! Waiting until at least 1 other participant is present...");

    const maxWaitOtherMs = 5 * 60 * 1000;
    const waitStart = Date.now();
    let otherPresent = false;
    while (Date.now() - waitStart < maxWaitOtherMs) {
      const count = await page.evaluate(() => {
        const peopleBtn = Array.from(document.querySelectorAll("button")).find((b) =>
          /people|show everyone|participants/i.test(b.getAttribute("aria-label") || b.textContent || "")
        );
        const txt = (peopleBtn?.getAttribute("aria-label") || peopleBtn?.textContent || "").trim();
        const m = txt.match(/(\d+)/);
        if (m) return parseInt(m[1], 10);
        const participantEls = document.querySelectorAll("[data-participant-id]");
        return participantEls.length || 1;
      }).catch(() => 1);
      if (count >= 2) {
        otherPresent = true;
        log(`Detected ${count} participants in call. Holding ${Math.max(staySec, 20)}s for recording/transcription...`);
        break;
      }
      await page.waitForTimeout(5000);
    }

    if (otherPresent) {
      // Hold briefly while real participant(s) are present so Google keeps recording after bot leaves
      await page.waitForTimeout(Math.max(staySec, 20) * 1000);
    } else {
      log("No other participant joined within 5 min; leaving cleanly.");
    }

    // Leave cleanly (recording & transcription continue while other participants remain!)
    const left = await tryClickButton(page, [/leave call/i], 5000);
    log(left ? "Left meeting cleanly." : "Leave button not found; closing browser context.");
    await page.waitForTimeout(1500);
  } finally {
    await context.close();
  }
  log("Done.");
}

async function runCheckLoginMode(profileDir: string) {
  if (!fs.existsSync(profileDir)) {
    console.log(
      JSON.stringify({
        ok: false,
        status: "NO_PROFILE",
        profileDir,
        checkedAt: new Date().toISOString(),
        message: "Bot Chrome profile folder not found. Run npm run meet:bot:login once.",
      })
    );
    process.exitCode = 2;
    return;
  }

  const context = await launchBotContext(profileDir, true);
  const page = context.pages()[0] || (await context.newPage());
  try {
    await page.goto("https://meet.google.com/", { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForTimeout(3000);
    const currentUrl = page.url();
    const onLoginPage = currentUrl.includes("accounts.google.com");
    const hasSignInBtn = await page
      .getByRole("link", { name: /^sign in$/i })
      .first()
      .isVisible({ timeout: 1500 })
      .catch(() => false);
    const loggedIn = !onLoginPage && !hasSignInBtn;
    console.log(
      JSON.stringify({
        ok: loggedIn,
        status: loggedIn ? "LIVE" : "EXPIRED",
        url: currentUrl,
        profileDir,
        checkedAt: new Date().toISOString(),
        message: loggedIn
          ? "Bot Chrome session is signed in and ready."
          : "Bot session expired or signed out. Run npm run meet:bot:login to re-authenticate.",
      })
    );
    if (!loggedIn) process.exitCode = 2;
  } finally {
    await context.close();
  }
}

async function main() {
  const isLogin = process.argv.includes("--login");
  const isCheckLogin = process.argv.includes("--check-login");
  const profileDir = parseArg("--profile=") || DEFAULT_PROFILE_DIR;

  if (isLogin) {
    await runLoginMode(profileDir);
    return;
  }

  if (isCheckLogin) {
    await runCheckLoginMode(profileDir);
    return;
  }

  const meetUrl = parseArg("--url=") || process.argv.find((a) => /^https:\/\/meet\.google\.com\//i.test(a));
  if (!meetUrl) {
    console.error("Usage:");
    console.error("  npm run meet:bot:login");
    console.error("  npm run meet:bot:trigger -- --url=https://meet.google.com/xxx-yyyy-zzz [--stay=15] [--headless=true]");
    process.exit(1);
  }

  const staySec = Number(parseArg("--stay=") || "15") || 15;
  const headlessArg = parseArg("--headless=");
  const headless = headlessArg ? headlessArg !== "false" : true;

  await runTriggerMode(meetUrl, profileDir, staySec, headless);
}

main().catch((err) => {
  console.error("[MEET-BOT ERROR]", err?.message || err);
  process.exit(1);
});
