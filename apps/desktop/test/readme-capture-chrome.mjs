/** Capture README screenshots from Vite preview pages with Chrome.
 * Start the preview server first: pnpm --filter @vela/desktop test:trace:preview
 * Then: node apps/desktop/test/readme-capture-chrome.mjs
 */
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = resolve(here, "../../../assets/readme");
const origin = process.env.VELA_README_ORIGIN ?? "http://127.0.0.1:5179";
mkdirSync(outDir, { recursive: true });

const prices = [
  { model: "openai-codex/gpt-6.1-sol", currency: "CNY", input: 8, output: 32, cacheWrite: 16, cacheRead: 2 },
  { model: "opencode-go/deepseek-v4.1-flash", currency: "CNY", input: 2, output: 4, cacheWrite: 1, cacheRead: 0.5 },
  { model: "openai-codex/gpt-6-luna", currency: "USD", input: 0.7, output: 2.8, cacheWrite: 1.4, cacheRead: 0.14 },
];

const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH ?? "/usr/bin/google-chrome",
  args: ["--disable-gpu", "--hide-scrollbars"],
});

async function shot(name, url, size, prepare) {
  const page = await browser.newPage({ viewport: size, deviceScaleFactor: 2 });
  page.setDefaultTimeout(15000);
  await page.goto(url, { waitUntil: "networkidle" });
  if (prepare) await prepare(page);
  await page.waitForTimeout(800);
  const path = resolve(outDir, name);
  await page.screenshot({ path, type: "png" });
  await page.close();
  console.log("captured", name);
}

try {
  if (!process.env.VELA_README_SKIP_DONE) await shot("vela-papertrail-usage.png", `${origin}/test/usage-costs-preview.html?en`, { width: 1200, height: 860 }, async page => {
    await page.evaluate(sample => {
      localStorage.setItem("vela.modelPrices", JSON.stringify(sample));
      localStorage.setItem("vela.costDisplayCurrency", JSON.stringify("USD"));
    }, prices);
    await page.reload({ waitUntil: "networkidle" });
    await page.getByRole("button", { name: "All history" }).click();
    await page.getByText("Estimated cost").waitFor();
  });

  if (!process.env.VELA_README_SKIP_DONE) await shot("vela-papertrail-models.png", `${origin}/test/models-settings-preview.html?locale=en`, { width: 980, height: 780 }, async page => {
    await page.getByText("Prefer latest catalog").waitFor();
  });

  await shot("vela-papertrail-skills.png", `${origin}/test/skills-market-preview.html?locale=en`, { width: 860, height: 780 }, async page => {
    await page.getByText("Marketplace", { exact: true }).click();
    await page.getByPlaceholder("Search skills…").waitFor();
  });

  await shot("vela-papertrail-intelligent-ui.png", `${origin}/test/readme-features-preview.html?scene=intelligent-ui`, { width: 1440, height: 960 }, async page => {
    await page.getByText("Keep filters across views").waitFor();
  });

  await shot("vela-papertrail-workbench.png", `${origin}/test/readme-features-preview.html?scene=workbench`, { width: 1440, height: 960 }, async page => {
    await page.getByText("export function readFilters").waitFor();
    const hideTrees = page.getByTitle("Hide file tree");
    const count = await hideTrees.count();
    for (let i = 0; i < count; i++) await hideTrees.nth(0).click();
    await page.getByText("serializeFilters").first().waitFor();
  });

  await shot("vela-papertrail-collapsed.png", `${origin}/test/readme-features-preview.html?scene=collapsed`, { width: 1440, height: 960 }, async page => {
    await page.getByRole("button", { name: "Expand", exact: true }).waitFor();
    await page.locator(".user-bubble-viewport[data-collapsed]").waitFor();
  });
} finally {
  await browser.close();
}
