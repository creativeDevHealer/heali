import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

const base = (process.argv[2] || "https://www.heali.co.il").replace(/\/$/, "");
const output = path.join(os.tmpdir(), "heali-mobile-qa");
const settleMs = Number(process.argv[5] ?? 1200);
const routes = process.argv[3]?.split(",") ?? ["/", "/discovery", "/packages", "/login", "/register/practitioner", "/practitioner-agreement"];
const viewports = (process.argv[4] ? process.argv[4].split(",").map((value) => Number(value)) : [320, 390, 1280]).map((width) => ({
  width, height: width < 600 ? 844 : 800,
}));

await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true });
const results = [];
try {
  for (const viewport of viewports) {
    const context = await browser.newContext({ viewport, deviceScaleFactor: 1, isMobile: viewport.width < 600, hasTouch: viewport.width < 600 });
    for (const route of routes) {
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message.slice(0, 160)));
      let status = 0;
      try {
        const response = await page.goto(`${base}${route}`, { waitUntil: "domcontentloaded", timeout: 30000 });
        status = response?.status() ?? 0;
        await page.getByRole("button", { name: /^(דחייה|Decline)$/ }).first().click({ timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(settleMs);
        const metrics = await page.evaluate(() => {
          const text = [...document.querySelectorAll("h1,h2,h3,p,button,a")]
            .filter((element) => {
              const style = getComputedStyle(element);
              const box = element.getBoundingClientRect();
              return style.visibility !== "hidden" && style.display !== "none" && box.width > 0 && box.height > 0 && element.textContent?.trim();
            })
            .map((element) => ({ tag: element.tagName, text: element.textContent?.trim().slice(0, 70), box: element.getBoundingClientRect() }));
          const clipped = text.filter(({ box }) => box.width > window.innerWidth + 5 && getComputedStyle(document.body).overflowX !== "auto")
            .slice(0, 5).map(({ tag, text }) => `${tag}: ${text}`);
          return {
            viewportWidth: window.innerWidth,
            documentWidth: document.documentElement.scrollWidth,
            bodyWidth: document.body.scrollWidth,
            clipped,
            title: document.title,
          };
        });
        const name = `${viewport.width}-${route.replace(/\W+/g, "-") || "home"}.png`;
        await page.screenshot({ path: path.join(output, name), fullPage: true, animations: "disabled" });
        if (viewport.width < 600) await page.screenshot({ path: path.join(output, `viewport-${name}`), animations: "disabled" });
        results.push({ route, width: viewport.width, status, finalUrl: page.url(), ...metrics, errors, screenshot: path.join(output, name) });
      } catch (error) {
        results.push({ route, width: viewport.width, status, error: String(error).slice(0, 240), errors });
      }
      await page.close();
    }
    await context.close();
  }
} finally {
  await browser.close();
}
for (const result of results) console.log(JSON.stringify(result));
