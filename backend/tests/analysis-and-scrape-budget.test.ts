import { describe, it } from "node:test";
import { expect } from "./expect";
import {
  ANALYSIS_HEADING,
  analysisBlueprint,
  analysisDirective,
  hasAnalysisDirective,
  withAnalysisDirective,
} from "../src/server/ai/analysis";
import { buildSystemPrompt, DEFAULT_TOOLS, type AgentConfig } from "../src/server/ai/agent";
import { fetchSinglePage, newHostState, ScrapeBudgetError } from "../src/server/knowledge/scrape";
import { AGENTIC_TEMPLATES } from "../../frontend/src/lib/agent-templates";

const agent = (over: Partial<AgentConfig> = {}): AgentConfig => ({
  id: "a1",
  workspaceId: "w1",
  name: "Broker",
  description: "Live broker",
  category: "Finance & Markets",
  language: "English",
  instructions: "Be precise.",
  welcomeMessage: null,
  fallbackMessage: null,
  temperature: 0.3,
  maxTokens: 2048,
  memoryTurns: 4,
  tools: { ...DEFAULT_TOOLS },
  model: null,
  imageModel: null,
  commands: [],
  ...over,
});

describe("Agentic closing analysis", () => {
  it("picks a domain-specific checklist per category and template", () => {
    expect(analysisBlueprint("Finance & Markets").join(" ")).toContain("Valuation");
    expect(analysisBlueprint("Real Estate & Land").join(" ")).toContain("RERA");
    expect(analysisBlueprint("Sports").join(" ")).toContain("Form");
    expect(analysisBlueprint("Business & Ops", "agri-mandi-tracker").join(" ")).toContain("MSP");
    expect(analysisBlueprint("Something else").join(" ")).toContain("Key insights");
  });

  it("builds a directive that is only added once", () => {
    const d = analysisDirective("Gaming");
    expect(d).toContain(ANALYSIS_HEADING);
    expect(d).toContain("Bottom line");
    expect(d).toContain("Confidence");
    expect(hasAnalysisDirective(d)).toBe(true);
    const once = withAnalysisDirective("Base instructions.", "Gaming");
    expect(withAnalysisDirective(once, "Gaming")).toBe(once);
  });

  it("is written into every Agentic template and leaves room in the token budget", () => {
    expect(AGENTIC_TEMPLATES.length > 0).toBe(true);
    for (const t of AGENTIC_TEMPLATES) {
      expect(hasAnalysisDirective(t.instructions)).toBe(true);
      expect(t.instructions.length < 8000).toBe(true);
      expect(t.maxTokens >= 3072).toBe(true);
    }
  });

  it("is injected at runtime for live-research agents that predate the template change", () => {
    const live = buildSystemPrompt(agent({ tools: { ...DEFAULT_TOOLS, autoSearch: true, marketData: true } }), []);
    expect(live).toContain(ANALYSIS_HEADING);
    const plain = buildSystemPrompt(agent(), []);
    expect(plain).not.toContain(ANALYSIS_HEADING);
    const templated = buildSystemPrompt(
      agent({ instructions: withAnalysisDirective("Be precise.", "Finance & Markets"), tools: { ...DEFAULT_TOOLS, autoSearch: true } }),
      [],
    );
    expect(templated.split(ANALYSIS_HEADING).length - 1 >= 1).toBe(true);
    expect(templated.split("# Closing Analysis (required)").length - 1).toBe(1);
  });
});

describe("Scrape time budget and blocked-host handling", () => {
  const realFetch = globalThis.fetch;
  const longText = "Readable page content. ".repeat(30);

  const installFetch = (calls: string[]) => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const u = String(input instanceof Request ? input.url : input);
      calls.push(u);
      if (u.startsWith("https://r.jina.ai/")) {
        return Response.json({ data: { title: "Reader title", url: u.replace("https://r.jina.ai/", ""), content: longText } });
      }
      return new Response("blocked", { status: 520 });
    }) as typeof fetch;
  };

  it("stops retrying a host that rejects direct requests and goes straight to the reader", async () => {
    const calls: string[] = [];
    installFetch(calls);
    try {
      const hostState = newHostState();
      const first = await fetchSinglePage("https://blocked.example.com/a", undefined, undefined, { hostState });
      expect(first.via).toBe("jina");
      expect(hostState.directFailures.get("blocked.example.com")).toBe(1);

      calls.length = 0;
      const second = await fetchSinglePage("https://blocked.example.com/b", undefined, undefined, { hostState });
      expect(second.via).toBe("jina");
      expect(calls.filter((c) => c.startsWith("https://blocked.example.com")).length).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  it("refuses to start a page once the time budget is spent", async () => {
    const calls: string[] = [];
    installFetch(calls);
    try {
      let threw: unknown = null;
      try {
        await fetchSinglePage("https://slow.example.com/", undefined, undefined, { deadlineAt: Date.now() - 1 });
      } catch (e) {
        threw = e;
      }
      expect(threw instanceof ScrapeBudgetError).toBe(true);
      expect(calls.length).toBe(0);
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
