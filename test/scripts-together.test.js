import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { loadPage } from "./helpers/loadPage.js";

// Piège trouvé le 29/12/2026 : chaque test charge peu de fichiers, donc un `const frPct` dans assistant.js
// entrait en collision avec `function frPct` d'insights.js SANS qu'aucun test ne le voie — en vrai, tout
// assistant.js échouait au chargement (Victor muet). Ce test charge TOUS les scripts, dans l'ordre d'index.html.
describe("index.html — tous les scripts ensemble", () => {
  it("se chargent dans l'ordre sans redéclaration ni erreur", () => {
    const html = readFileSync("index.html", "utf8");
    const files = [...html.matchAll(/<script src="js\/([a-z0-9-]+\.js)/g)].map((m) => m[1]).filter((f) => f !== "auth.js");
    expect(files.length).toBeGreaterThan(15);
    expect(() => loadPage(files)).not.toThrow();
  });
});
