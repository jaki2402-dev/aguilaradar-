import { describe, it, expect, vi } from "vitest";
import { fetchRetry } from "../scripts/lib/fetch-retry.mjs";
const R = (status, ra) => ({ ok: status < 400, status, headers: { get: () => ra ?? null } });
describe("fetchRetry", () => {
  it("réessaie après un 429 puis réussit", async () => {
    global.fetch = vi.fn().mockResolvedValueOnce(R(429, "1")).mockResolvedValueOnce(R(200));
    const sleep = vi.fn().mockResolvedValue();
    const res = await fetchRetry("u", {}, 3, sleep);
    expect(res.ok).toBe(true);
    expect(sleep).toHaveBeenCalledWith(1000);
  });
  it("ne réessaie pas un 404 et rend le 429 final tel quel", async () => {
    global.fetch = vi.fn().mockResolvedValue(R(404));
    expect((await fetchRetry("u", {}, 3, async () => {})).status).toBe(404);
    expect(fetch).toHaveBeenCalledTimes(1);
    global.fetch = vi.fn().mockResolvedValue(R(429));
    expect((await fetchRetry("u", {}, 3, async () => {})).status).toBe(429);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
