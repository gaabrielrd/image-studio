// Run after npm run build with playwright-core and Chromium available.
// The entire studio, including all API endpoints, is served in-memory.
const { chromium } = require("playwright-core");
const assert = require("node:assert/strict");
const path = require("node:path");
const root = path.resolve(__dirname, "../dist");
async function run() {
  const browser = await chromium.launch();
  try {
    const p = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    const conversations = new Map();
    p.on("pageerror", (err) => errors.push(err.message));
    p.setDefaultTimeout(3500);
    const state = {
      presets: [
        { id: "fixture", name: "Céu azul", category: "Scenery", pony: "blue sky", qwen: "A blue sky." },
      ],
      recipes: [],
      draft: null,
      favorites: [],
      jobs: [],
      capabilities: {
        connected: true,
        exportFormats: ["png", "jpeg", "webp", "avif"],
        qwen: true,
        promptModel: true,
        chatModel: true,
        img2img: true,
        ponyReferences: true,
      },
    };
    await p.route("**/*", async (r) => {
      const req = r.request(),
        url = new URL(req.url()),
        route = url.pathname;
      assert.equal(url.origin, "http://frame.test");
      const body = req.postDataJSON.bind(req);
      if (route === "/" || /^\/assets\/[\w.-]+$/.test(route))
        return r.fulfill({ path: path.join(root, route === "/" ? "index.html" : route) });
      if (route.startsWith("/media/"))
        return r.fulfill({
          contentType: "image/svg+xml",
          body: '<svg xmlns="http://www.w3.org/2000/svg" width="768" height="768"/>',
        });
      if (route === "/api/state" || route === "/api/status") return r.fulfill({ json: state });
      if (route === "/api/run/chat") {
        const payload = body();
        assert.deepEqual(Object.keys(payload).sort(), ["conversationId", "prompt"]);
        const id = payload.conversationId ?? "thread-" + conversations.size;
        const turns = conversations.get(id) || [];
        payload.conversationId = id;
        const job = {
          id: id + "-" + turns.length, kind: "chat", created: Date.now() / 1000,
          status: "queued", payload, title: turns[0]?.payload.prompt || payload.prompt,
        };
        job.stats = { stages: [{ name: "queue", start: job.created }] };
        turns.push(job);
        conversations.set(id, turns);
        state.jobs = [job, ...state.jobs.filter((j) => j.payload.conversationId !== id)];
        return r.fulfill({ json: job, status: 202 });
      }
      if (route.startsWith("/api/conversations/")) {
        const id = route.split("/").at(-1);
        if (req.method() === "DELETE") {
          conversations.delete(id);
          state.jobs = state.jobs.filter((j) => j.payload.conversationId !== id);
          return r.fulfill({ json: { removed: true } });
        }
        return r.fulfill({ json: conversations.get(id) });
      }
      if (route === "/api/draft") {
        state.draft = { value: body() };
        return r.fulfill({ json: {} });
      }
      if (route === "/api/favorites") {
        state.favorites = body().items;
        return r.fulfill({ json: {} });
      }
      if (route === "/api/recipes") {
        const recipe = { ...body(), id: "recipe" };
        state.recipes = [recipe];
        return r.fulfill({ json: recipe });
      }
      if (route.startsWith("/api/history/") && req.method() === "DELETE") {
        assert.deepEqual(body(), {deleteFiles:true});
        const [, , , jobId, , imageId] = route.split("/");
        const job = state.jobs.find(j => j.id === jobId);
        const refs = job.images.filter(img => !imageId || imageId === img.id);
        state.favorites = state.favorites.filter(id => !refs.some(img => img.id === id));
        job.images = job.images.filter(img => !refs.includes(img));
        if (!job.images.length) state.jobs = state.jobs.filter(j => j.id !== jobId);
        return r.fulfill({ json: { job: job.images.length ? job : null, favorites: state.favorites, recipes: state.recipes, presets: state.presets, pendingFiles: [], removedIds: refs.map(img => img.id) } });
      }
      if (route === "/api/run/batches") {
        const job = {
          payload: body(),
          id: "new",
          kind: "batch",
          created: 1700000000,
          status: "queued",
          images: [],
        };
        state.jobs.unshift(job);
        return r.fulfill({ json: job });
      }
      errors.push(route);
      return r.abort();
    });
    const click = (name) => p.getByRole("button", { name, exact: true }).first().click();
    const idea = p.locator("#prompt-idea");
    const generate = p.locator(".generate");
    const esc = () => p.keyboard.press("Escape");
    const fit = async () =>
      assert(
        await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
        "horizontal overflow",
      );
    await p.addInitScript(() => localStorage.setItem("frame.language", "pt-BR"));
    await p.goto("http://frame.test/");
    await generate.waitFor();
    assert(await generate.isDisabled());
    assert.equal(await p.locator(".gallery-empty button").count(), 0);
    await click("Histórico");
    await click("Criar imagem");
    await p.locator(".model-choices button").first().click();
    await idea.fill("Um farol");
    const pos = () =>
      p
        .locator(".tool-row button")
        .evaluateAll((items) => items.map((i) => [i.offsetLeft, i.offsetTop]));
    const before = await pos();
    for (const name of ["Prompt final", "Assistente", "Evitar", "Referências", "Ajustes"]) {
      await click(name);
      assert.deepEqual(await pos(), before);
      assert.equal(await p.locator("#composer-panel").count(), 1);
      await esc();
    }
    await click("Adicionar preset");
    await p.locator("dialog[open] input[type=search]").fill("ceu");
    await p.locator(".picker-list .catalog-pick").click();
    await esc();
    assert(await p.evaluate(() => document.activeElement.textContent.includes("Adicionar preset")));
    await click("Prompt final");
    assert.equal(await p.locator(".actual-prompt").textContent(), "A blue sky. Um farol");
    await click("Editar manualmente");
    await idea.fill("Uma praia");
    await click("Reconstruir com presets");
    assert.equal(await idea.inputValue(), "Um farol");
    await click("Desfazer reconstrução");
    assert.equal(await idea.inputValue(), "Uma praia");
    await p.locator(".model-choices button").last().click();
    await p.locator(".model-choices button").first().click();
    assert.equal(await idea.inputValue(), "Uma praia");
    await click("4 imagens");
    await p.locator(".format-trigger").click();
    await p.locator(".canvas-options button").nth(3).click();
    const format = p.locator(".export-settings").getByLabel("Formato do arquivo");
    await format.selectOption("webp");
    assert.equal(await p.getByLabel("Redimensionamento").count(), 0);
    await p.getByLabel("Tamanho do arquivo").selectOption("custom");
    const w = p.locator(".export-settings input").first();
    await w.fill("47");
    assert(await generate.isDisabled());
    await w.fill("128");
    assert.equal(await p.getByLabel("Redimensionamento").inputValue(), "lanczos");
    assert(await generate.isEnabled());
    await p.getByLabel("Tamanho do arquivo").selectOption("native");
    await click("Ajustes");
    const steps = p.locator(".sampling-settings input").first();
    await steps.fill("55");
    assert(await generate.isDisabled());
    await steps.fill("20");
    await p.locator(".recipe-trigger").click();
    await p.locator(".recipe-settings button[type=submit]").click();
    await p.locator(".sidebar-recipes button").waitFor();
    await esc();
    await generate.click();
    await p.locator(".pending-output").first().waitFor();
    const job = state.jobs[0];
    assert.equal(job.payload.prompt, "Uma praia");
    assert.equal(job.payload.width, 832);
    assert.equal(job.payload.outputWidth, 832);
    assert.equal(job.payload.exportFormat, "webp");
    assert.equal(job.payload.qty, 4);
    assert.equal(job.payload.steps, 20);
    assert.equal(await p.locator(".pending-output").count(), 4);
    await idea.fill("Outra cena");
    job.status = "completed";
    job.images = [1, 2, 3, 4].map((i) => ({ id: "im" + i, seed: 41 + i, exportFormat: job.payload.exportFormat }));
    await p.locator(".image-open").first().waitFor({ timeout: 5500 });
    await click("Histórico");
    await click("Comparar imagem com seed 42");
    await click("Comparar imagem com seed 43");
    await click("Comparar 2 imagens");
    assert.equal(await p.locator(".image-open").count(), 2);
    await click("Voltar à grade");
    await click("Favoritar imagem com seed 42");
    await p.locator(".output-actions button[aria-label^=Favoritar][aria-pressed=true]").waitFor();
    await click("Somente favoritas");
    assert.equal(await p.locator(".image-open").count(), 1);
    await p.locator(".image-open").click();
    await p.locator(".lightbox[open]").waitFor();
    const download = p.locator(".lightbox .download-link");
    assert.equal(await download.getAttribute("download"), "frame-42.webp");
    await p.locator(".lightbox").getByLabel("Formato do arquivo").selectOption("jpeg");
    assert.equal(await download.getAttribute("download"), "frame-42.jpg");
    assert.equal(await download.getAttribute("href"), "/media/im1?format=jpeg");
    assert.equal(job.payload.exportFormat, "webp");
    await esc();
    await click("Detalhes do lote");
    assert((await p.locator(".batch-details").innerText()).includes("Uma praia"));
    await click("Reutilizar configuração");
    assert.equal(await idea.inputValue(), "Uma praia");
    await idea.fill("Uma ponte");
    await click("Prompt final");
    assert.equal(await p.locator(".actual-prompt").first().textContent(), "Uma ponte");
    await click("Biblioteca");
    await p.locator(".catalog-tabs button").last().click();
    await p.locator(".recipe-catalog button").click();
    assert.equal(await idea.inputValue(), "Uma praia");
    for (const [width, height] of [
      [1280, 720],
      [1366, 768],
      [1440, 900],
      [1920, 1080],
    ]) {
      await p.setViewportSize({ width, height });
      for (const name of ["Criar", "Histórico", "Biblioteca"]) {
        await click(name);
        await fit();
      }
    }
    await click("Histórico");
    await click("Remover imagem do histórico com seed 42");
    assert((await p.locator(".history-confirm[open]").innerText()).includes("permanentemente"));
    await click("Cancelar");
    assert.equal(job.images.length,4);
    await click("Remover imagem do histórico com seed 42");
    await click("Apagar do disco");
    await p.getByRole("button",{name:"Ampliar imagem com seed 42"}).waitFor({state:"detached"});
    assert.equal(await p.locator(".image-open").count(),3);
    assert.deepEqual(state.favorites,[]);
    await click("Remover lote do histórico");
    await esc();
    assert.equal(state.jobs.length,1);
    await click("Remover lote do histórico");
    await click("Apagar do disco");
    await p.getByText("O histórico está vazio").waitFor();
    assert.equal(state.jobs.length,0);
    assert.equal(state.recipes.length,1);
    await click("Conversas");
    const message = p.getByLabel("Mensagem para o modelo local");
    assert.equal(await p.locator(".chat-compose select").count(), 0);
    assert.equal(await p.locator(".sidebar-recipes").count(), 0);
    assert.equal(await p.locator(".chat-layout").getByText(/ajustador|prompt de criar|usar em criar/i).count(), 0);
    const reply = (text) => {
      const current = state.jobs[0], t = current.created;
      Object.assign(current, {
        status: "completed", result: text,
        finished: t + 39,
        stats: {
          stages: ["queue", "dispatch", "load", "context", "input", "reasoning", "generate", "finalize"]
            .map((name, i) => ({name, start: t + [0, 0.3, 0.7, 8.4, 8.6, 17, 20, 38.8][i]})),
          inputTokens: 314, outputTokens: 84, tokensPerSecond: current.id.endsWith("-1") ? 4.05 : 3.92,
        },
      });
    };
    const panel = p.locator(".chat-stats");
    assert(await panel.getByText("Desempenho", {exact:true}).first().isVisible());
    await message.fill("Farol ao pôr do sol");
    await message.press("Enter");
    await p.locator(".chat-question").waitFor();
    assert(await p.locator(".chat-compose button").isDisabled());
    await panel.getByRole("status").filter({hasText:"Na fila local"}).waitFor();
    const pending = state.jobs[0];
    pending.status = "running";
    pending.stats.stages.push({ name: "generate", start: Date.now() / 1000 });
    pending.stats.tokensPerSecond = 3.75;
    await panel.locator('[aria-current="step"]').getByText("Geração de texto").waitFor({ timeout: 7000 });
    assert.equal(await panel.locator(".stats-speed strong").innerText(), "3,75");
    reply("A lighthouse at sunset.");
    await p.locator(".chat-reply").waitFor({ timeout: 7000 });
    await message.fill("Troque a luz por luar");
    await click("Enviar");
    await p.locator(".chat-question").nth(1).waitFor();
    await click("Nova conversa");
    assert.equal(await message.inputValue(), "");
    reply("A moonlit lighthouse.");
    await message.fill("Uma flor");
    await click("Enviar");
    await p.getByText("Uma flor", { exact: true }).first().waitFor();
    reply("A flower.");
    await p.getByText("A flower.", { exact: true }).waitFor({ timeout: 7000 });
    await p.locator(".chat-item button[title='Farol ao pôr do sol']").click();
    await p.getByText("A moonlit lighthouse.", { exact: true }).waitFor();
    assert.equal(await p.locator(".chat-question").count(), 2);
    await p.locator(".queue-indicator").waitFor({state: "detached", timeout: 7000});
    await p.locator(".toast:not(:empty)").waitFor({state: "detached", timeout: 7000});
    await panel.locator(".stats-status.completed").waitFor();
    assert.equal(await panel.locator(".stats-speed strong").innerText(), "4,05");
    assert.equal(await panel.locator(".stats-steps li").count(), 8);
    const pickResponse = p.getByLabel("Estatísticas da resposta");
    await pickResponse.selectOption("thread-0-0");
    assert.equal(await panel.locator(".stats-speed strong").innerText(), "3,92");
    await pickResponse.selectOption("");
    for (const width of [1440, 1024, 760, 390]) {
      await p.setViewportSize({ width, height: 800 });
      await fit();
      if (process.env.CHAT_PREVIEW) await p.screenshot({path: path.join(process.env.CHAT_PREVIEW, "chat-" + width + ".png")});
    }
    const switcher = p.getByLabel("Abrir conversa");
    await click("Desempenho do modelo");
    await panel.locator(".stats-steps").waitFor();
    await fit();
    await click("Desempenho do modelo");
    await switcher.selectOption("thread-1");
    await p.getByText("A flower.", { exact: true }).waitFor();
    await switcher.selectOption("thread-0");
    await p.getByText("A moonlit lighthouse.", { exact: true }).waitFor();
    await p.setViewportSize({ width: 1440, height: 900 });
    await p.reload();
    await click("Conversas");
    await p.locator(".chat-item button[title='Farol ao pôr do sol']").click();
    await p.getByText("A moonlit lighthouse.", { exact: true }).waitFor();
    assert.equal(await p.getByRole("button", { name: "Usar em Criar" }).count(), 0);
    await click("Excluir conversa Farol ao pôr do sol");
    await esc();
    assert.equal(conversations.size, 2);
    await click("Excluir conversa Farol ao pôr do sol");
    await click("Excluir conversa");
    await p.getByText("A flower.", { exact: true }).waitFor();
    assert.equal(conversations.size, 1);
    await click("Excluir conversa Uma flor");
    await click("Excluir conversa");
    await p.locator(".chat-welcome").waitFor();
    assert.equal(await message.inputValue(), "");
    await message.fill("Olá");
    await message.press("Shift+Enter");
    assert((await message.inputValue()).includes("\n"));
    assert.equal(conversations.size, 0);
    assert.deepEqual(errors, []);
    console.log(
      "Desktop UI passed: creation, manual prompt, presets, output, queue, history, compare, favorites, reuse, recipes, chat, 4 viewport sizes.",
    );
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
