import { describe, it, expect } from "vitest";
import { loadPage } from "./helpers/loadPage.js";
describe("cachedJson (config.js)", () => {
  it("dédoublonne, met en cache, réessaie un 429 et rend le dernier vrai résultat en secours", async () => {
    const dom = loadPage(["config.js"]);
    let calls = 0;
    dom.window.fetch = async () => { calls++; return { ok: true, json: async () => ({ n: calls }) }; };
    const [a, b] = await Promise.all([dom.window.cachedJson("u1"), dom.window.cachedJson("u1")]);
    expect(a).toEqual({ n: 1 }); expect(b).toEqual({ n: 1 });
    await dom.window.cachedJson("u1");
    expect(calls).toBe(1);
    let n = 0;
    dom.window.fetch = async () => (++n === 1 ? { ok: false, status: 429 } : { ok: true, json: async () => ({ ok: 1 }) });
    expect(await dom.window.cachedJson("u2", { tries: 2 })).toEqual({ ok: 1 });
    dom.window.fetch = async () => ({ ok: false, status: 500 });
    expect(await dom.window.cachedJson("u1", { ttlMs: 0, tries: 1 })).toEqual({ n: 1 });
    await expect(dom.window.cachedJson("jamais-vu", { tries: 1 })).rejects.toMatchObject({ status: 500 });
  });
});
