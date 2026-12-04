/**
 * Closing "📊 Analysis" section for Agentic AI answers.
 *
 * Every live-research agent (stock broker, real estate, exams, sports, ...) ends its answer with its own synthesis of the
 * data it just fetched: a verdict, the drivers, the risks and what to watch next. The shape of that analysis depends on the
 * domain, so each category gets its own checklist. Pure functions only, so it runs on the server, in the browser and in tests.
 */

export const ANALYSIS_HEADING = "📊 Analysis";

/** Domain-specific talking points the closing analysis should cover (the bottom line and confidence are always added). */
const BLUEPRINTS: Record<string, string[]> = {
  equity: [
    "**Trend & momentum:** where the price sits versus its day range and 52-week range, and what the move says about momentum",
    "**Valuation & fundamentals:** P/E, market cap, dividend or earnings context compared with peers or the index, when the sources give it",
    "**Catalysts:** news, results, filings or sector cues that could move it next",
    "**Risks:** what could go wrong (valuation, sector headwinds, global cues, liquidity on the exchange)",
    "**Outlook:** short-term (days) and medium-term (weeks to months) view, as an analyst opinion and never as a guarantee",
  ],
  markets: [
    "**Trend & momentum:** direction and strength of the move over the day, week and month",
    "**Drivers:** the macro, currency, rates, supply/demand or sentiment factors behind it",
    "**Key levels:** support/resistance or price zones worth watching",
    "**Risks:** event risk, volatility, regulation or liquidity",
    "**Outlook:** short-term and medium-term view, clearly labelled as opinion",
  ],
  realestate: [
    "**Price trend:** how rates have moved and how they compare with nearby localities or the government circle rate",
    "**Growth drivers:** metro, highway, airport, IT-hub or industrial catalysts and their timelines",
    "**Demand & yield:** end-user versus investor demand, rental yield and resale liquidity",
    "**Risks & due diligence:** title, RERA, zoning, encumbrance and approval checks to do before paying",
    "**Investment view:** who this suits (end-use, short hold, long hold) with a realistic horizon",
  ],
  education: [
    "**What this means for you:** the practical impact on the student's plan",
    "**Strategy:** how to prepare or act, ordered by priority",
    "**Dates & deadlines:** the next dates that matter",
    "**Pitfalls:** common mistakes and risks to avoid",
    "**Next steps:** a short, concrete checklist",
  ],
  sports: [
    "**Form & momentum:** recent results, streaks and injuries or team news",
    "**Key matchups:** the players, tactics or conditions likely to decide it",
    "**Numbers that matter:** the stats or standings math behind the story",
    "**Outlook:** a reasoned prediction or scenario range, labelled as opinion",
  ],
  gaming: [
    "**Impact:** what the update, event or result changes for players or teams",
    "**Winners & losers:** which characters, items, strategies or teams benefit",
    "**What to do:** the practical move (play, buy, wait, switch)",
    "**Outlook:** what is likely coming next based on the sources",
  ],
  business: [
    "**Strategic read:** what the facts say about the company or market position",
    "**Strengths & gaps:** where it leads and where it is exposed",
    "**Opportunities & threats:** moves worth making or watching",
    "**Recommended actions:** prioritised next steps",
  ],
  legal: [
    "**What it means:** the plain-language implication for the person or business",
    "**Action items & deadlines:** filings, payments or compliance steps with dates",
    "**Risks & penalties:** what happens if it is missed",
    "**Next steps:** what to verify with the official notification or a qualified CA or lawyer",
  ],
  news: [
    "**Why it matters:** the significance behind the headlines",
    "**Connections:** how the stories relate and what links them",
    "**What to watch:** the next developments to follow",
  ],
  shopping: [
    "**Verdict:** the best pick and why",
    "**Value for money:** price versus specs, history and alternatives",
    "**Pros & cons:** the trade-offs that matter",
    "**Buy or wait:** timing based on prices, offers and upcoming launches",
  ],
  travel: [
    "**Recommendation:** the best option for the traveller's goal",
    "**Cost & timing:** budget, best dates and booking window",
    "**Risks & logistics:** visa, weather, connections, safety or crowd factors",
    "**Next steps:** what to book or check first",
  ],
  agri: [
    "**Price trend:** recent movement versus MSP and last season",
    "**Drivers:** arrivals, weather, demand, exports and policy",
    "**Sell or hold view:** a reasoned suggestion for the farmer or trader",
    "**Risks:** weather, storage, price volatility and policy changes",
  ],
  general: [
    "**Key insights:** the most important conclusions from the data",
    "**Trade-offs & risks:** what could change the picture",
    "**Recommended next steps:** what to do or check next",
  ],
};

const CATEGORY_TO_BLUEPRINT: Array<[RegExp, keyof typeof BLUEPRINTS]> = [
  [/finance|market|stock|equity/i, "equity"],
  [/real\s*estate|land|property/i, "realestate"],
  [/educat|student|exam|study/i, "education"],
  [/sport/i, "sports"],
  [/gam(e|ing)|esport/i, "gaming"],
  [/legal|tax|compliance/i, "legal"],
  [/shopping|deal|commerce/i, "shopping"],
  [/travel|lifestyle/i, "travel"],
  [/business|ops|competitor/i, "business"],
  [/productiv|news|concierge/i, "news"],
];

/** Template ids whose domain is more specific than their category. */
const ID_TO_BLUEPRINT: Record<string, keyof typeof BLUEPRINTS> = {
  "stock-market-broker": "equity",
  "commodities-forex-crypto": "markets",
  "agri-mandi-tracker": "agri",
  "daily-news-concierge": "news",
};

/** Picks the analysis checklist for a template id or agent category. */
export function analysisBlueprint(category?: string | null, templateId?: string | null): string[] {
  if (templateId && ID_TO_BLUEPRINT[templateId]) return BLUEPRINTS[ID_TO_BLUEPRINT[templateId]]!;
  const cat = category?.trim() ?? "";
  for (const [re, key] of CATEGORY_TO_BLUEPRINT) if (re.test(cat)) return BLUEPRINTS[key]!;
  return BLUEPRINTS.general!;
}

/** True when the text already carries the closing-analysis rule, so it is never injected twice. */
export function hasAnalysisDirective(text: string | null | undefined): boolean {
  return Boolean(text && text.includes(ANALYSIS_HEADING));
}

/**
 * The instruction block that makes an agent finish every research-backed answer with a detailed analysis.
 * Written into each Agentic template and injected at runtime for older agents that were created without it.
 */
export function analysisDirective(category?: string | null, templateId?: string | null): string {
  const points = analysisBlueprint(category, templateId).map((p) => `- ${p}`).join("\n");
  return [
    "# Closing Analysis (required)",
    `Finish every answer that used live data, search results or sources with a last section titled "${ANALYSIS_HEADING}". It is your own synthesis of the data above, not a repeat of it, and it always comes after the facts, tables and links.`,
    "Cover:",
    "- **Bottom line:** a one-sentence verdict or takeaway",
    points,
    "- **Confidence:** High, Medium or Low, and what is verified by the sources versus inferred",
    "Rules:",
    "- Be specific: use the actual numbers, dates and names from the sources and cite them inline like [1].",
    "- For a quick single-value lookup (for example one price), keep the analysis to 3 short bullets (Bottom line, Context, What to watch) instead of the full list.",
    "- Label opinions and forecasts as analysis, never as guaranteed facts. Never invent data to fill a point; leave a point out when the sources do not support it.",
    "- Skip the section only for greetings, thanks and small talk. If your instructions require a disclaimer line, put it after the analysis as the very last line.",
  ].join("\n");
}

/** Appends the closing-analysis directive to template instructions unless it is already there. */
export function withAnalysisDirective(instructions: string, category?: string | null, templateId?: string | null): string {
  if (hasAnalysisDirective(instructions)) return instructions;
  return `${instructions.trimEnd()}\n\n${analysisDirective(category, templateId)}`;
}
