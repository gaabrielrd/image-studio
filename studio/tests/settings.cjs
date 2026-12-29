// Use an isolated Frame test server with an empty data directory and local ComfyUI.
// The browser sends all requests through that server, including draft saves.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const path = require("node:path");

async function run() {
  const port = Number(process.argv[2]);
  assert(port > 1024 && port < 65536 && ![8192, 8188, 5173].includes(port));
  const browser = await chromium.launch();
  try {
    const p = await browser.newPage({ locale: "pt-BR", viewport: { width: 1280, height: 800 } });
    const errors = [];
    p.on("pageerror", e => { errors.push(e.message); console.error(e.message); });
    p.on("response", async response => {
      if (!response.ok()) console.log(response.status(), response.url(), (await response.text()).slice(0, 180));
    });
    p.setDefaultTimeout(7500);
    await p.route("**/*", async route => {
      const url = new URL(route.request().url());
      assert.equal(url.origin, "http://frame.test");
      if (!url.pathname.startsWith("/api/")) {
        const root = process.env.FRAME_PREVIEW || path.resolve(__dirname, "../dist");
        return route.fulfill({ path: path.join(root, url.pathname === "/" ? "index.html" : url.pathname) });
      }
      url.hostname = "127.0.0.1";
      url.port = String(port);
      return route.fulfill({ response: await route.fetch({ url: url.href,
        headers: { ...route.request().headers(), Origin: "http://127.0.0.1:8192" } }) });
    });
    const button = name => p.getByRole("button", { name, exact: true }).first();
    const label = name => p.getByLabel(name, { exact: true });
    const shot = async name => {
      if (process.env.SCREEN_DIR)
        await p.screenshot({ path: path.join(process.env.SCREEN_DIR, name + ".png") });
    };
    await p.goto("http://frame.test/");
    await button("Create").waitFor();
    assert.equal(await p.locator("html").getAttribute("lang"), "en");
    await p.locator("#prompt-idea").fill("Um teste");
    await shot("create-en");
    if (process.env.FRAME_TEST_LORAS) {
      await button("LoRAs").click();
      await button("Switch to Qwen").click();
      const gallery = p.locator(".lora-grid");
      assert.equal(await gallery.locator("img").count(), 10);
      await gallery.locator("img").evaluateAll(images => Promise.all(images.map(image => image.decode())));
      await button("Preview Planetary").click();
      await p.locator(".lora-preview[open] img").waitFor();
      await p.getByText("Starting strength · 0.80").waitFor();
      await p.keyboard.press("Escape");
      if (process.env.FRAME_TEST_LORAS === "all") {
        const styles = require("../qwen-loras.json");
        assert.equal(styles.length, 10);
        assert.equal(await gallery.locator(".lora-pick:enabled").count(), 10);
        for (const {name, strength, guidance} of styles) {
          await button(name).click();
          const range = label("Strength · " + name);
          assert.equal(Number(await range.inputValue()), strength);
          const panel = p.getByRole("region", { name, exact: true });
          assert.equal(await panel.locator(".lora-hint").innerText(),
            guidance || "Frame default · " + strength.toFixed(2));
          await range.press("Home");
          assert.equal(await range.inputValue(), "0");
          await button("Reset strength · " + name).click();
          assert.equal(Number(await range.inputValue()), strength);
        }
        assert.equal(await p.locator(".lora-control").count(), 10);
        await button("Clear all").click();
        console.log("All ten LoRA defaults, availability, slider resets and hints passed.");
      }
      await button("mikkoani Style").click();
      await button("Xianxia Fantasy").click();
      const slider = label("Strength · mikkoani Style");
      await slider.press("ArrowLeft");
      assert.equal(await slider.inputValue(), "0.69");
      assert.equal(await label("Strength · Xianxia Fantasy").inputValue(), "0.5");
      await p.locator(".toast:not(:empty)").waitFor({ state: "detached" });
      await p.locator(".lora-layout").scrollIntoViewIfNeeded();
      await shot("loras-desktop");
      for (const width of [390, 320]) {
        await p.setViewportSize({ width, height: 800 });
        await p.locator(".lora-layout").scrollIntoViewIfNeeded();
        await shot("loras-" + width);
        assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
      }
      await p.setViewportSize({ width: 1280, height: 800 });
      await p.locator(".recipe-trigger").click();
      await p.locator(".recipe-settings button[type=submit]").click();
      await p.locator(".sidebar-recipes button").waitFor();
      await p.locator(".tool-row button").filter({hasText:"LoRAs"}).click();
      await button("Clear all").click();
      await p.locator(".sidebar-recipes button").click();
      assert.equal(await p.locator(".lora-summary .lora-chip").count(), 2);
      assert((await p.locator(".lora-summary").innerText()).includes("0.69"));
      await p.getByText("Saved on this computer").waitFor();
      await p.reload();
      await p.locator(".lora-summary .lora-chip").first().waitFor();
    }
    await button("Settings").click();
    await p.getByText("Connected", { exact: true }).waitFor();
    await shot("settings-en");
    await label("Language").selectOption("pt-BR");
    await button("Concluir").click();
    assert.equal(await p.locator("#prompt-idea").inputValue(), "Um teste");
    await p.getByText("Salvo neste computador").waitFor();
    await p.reload();
    await button("Configurações").click();
    await p.getByText("Conectado", { exact: true }).waitFor();
    await label("Idioma").selectOption("en");
    await label("Local port").fill("8192");
    await button("Test connection").click();
    await p.getByRole("alert").filter({hasText: "1024"}).waitFor();
    await label("Local port").fill("8188");
    await button("Test connection").click();
    await p.getByText("Connected", { exact: true }).waitFor();
    await label("llama.cpp port").fill("8188");
    assert(await button("Save changes").isDisabled());
    await label("llama.cpp port").fill("9023");
    await p.getByRole("checkbox", { name: "Pony · SDXL" }).uncheck();
    const gguf = label("GGUF");
    const textEnabled = p.getByRole("checkbox", { name: "Chat and prompt assistant" });
    const textGroup = p.getByRole("region", { name: "Chat and prompt assistant" });
    const imageOnly = await textGroup.locator(".error-text").count() > 0 || await gguf.isDisabled();
    const available = !imageOnly && await gguf.locator("option:enabled").first().getAttribute("value");
    if (available) await gguf.selectOption(available);
    const chosen = await gguf.inputValue();
    await shot("settings-text");
    if (imageOnly) await textEnabled.uncheck();
    await button("Save changes").click();
    await p.getByText("Settings saved.", { exact: true }).or(p.getByText(/Model changed/)).waitFor();
    await p.getByText("Saved on this computer").waitFor();
    await p.reload();
    await button("Settings").click();
    assert.equal(await textEnabled.isChecked(), !imageOnly);
    // Reveal the saved values without enabling an unavailable runtime on disk.
    if (imageOnly) await textEnabled.check();
    assert.equal(await label("llama.cpp port").inputValue(), "9023");
    assert.equal(await gguf.inputValue(), chosen);
    assert.equal(await p.getByRole("checkbox", { name: "Pony · SDXL" }).isChecked(), false);
    await p.keyboard.press("Escape");
    assert.equal(await p.locator(".model-choices button").count(), 1);
    await button("Library").click();
    await p.locator(".frame-library").getByText("Adventuring knight", {exact: true}).waitFor();
    await button("Chats").click();
    await label("Message for the local model").fill("My draft");
    await button("Settings").click();
    await p.getByText("Connected", {exact: true}).waitFor();
    for (const width of [768, 390, 320]) {
      await p.setViewportSize({ width, height: 740 });
      assert(await p.locator(".engine-scroll").evaluate(el => el.scrollWidth <= el.clientWidth));
      await shot("settings-" + width);
    }
    await button("Cancel").click();
    assert.equal(await label("Message for the local model").inputValue(), "My draft");
    assert.deepEqual(errors, []);
    console.log("Settings passed: English default, language persistence, model discovery, validation, save, reload, draft retention, narrow layouts.");
  } finally { await browser.close(); }
}
run().catch(err => { console.error(err); process.exitCode = 1; });
