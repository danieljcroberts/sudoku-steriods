import { describe, expect, it } from "vitest";
import workflow from "../.github/workflows/live-server.yml?raw";

describe("live server deploy workflow", () => {
  it("redeploys the Worker when the relay or the shared protocol changes", () => {
    expect(workflow).toMatch(/branches: \[main\]/);
    expect(workflow).toContain('- "server/**"');
    // worker.ts bundles src/core/live.ts and its imports.
    expect(workflow).toContain('- "src/core/**"');
    expect(workflow).toContain("working-directory: server");
    expect(workflow).toContain("wrangler@4 deploy");
    expect(workflow).not.toMatch(/\t/);
  });

  it("tests before deploying", () => {
    const test = workflow.indexOf(
      "npx vitest run server src/core/live.test.ts",
    );
    expect(test).toBeGreaterThan(0);
    expect(test).toBeLessThan(workflow.indexOf("wrangler@4 deploy"));
  });

  it("uses secrets for Cloudflare and skips without them", () => {
    for (const secret of ["CLOUDFLARE_API_TOKEN", "CLOUDFLARE_ACCOUNT_ID"]) {
      expect(workflow).toContain(`\${{ secrets.${secret} }}`);
    }
    expect(workflow).toContain(
      "if: env.CLOUDFLARE_API_TOKEN != '' && env.CLOUDFLARE_ACCOUNT_ID != ''",
    );
    expect(workflow).toContain("contents: read");
  });
});
