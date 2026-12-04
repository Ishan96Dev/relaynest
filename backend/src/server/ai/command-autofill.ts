import type { AgentCommand } from "../../lib/validation/schemas";

export interface CommandQuickPrompt {
  /** Short 1-tap button label (fits Telegram inline keyboard width <= 28 chars). */
  label: string;
  /** Full auto-filled prompt text that runs when selected. */
  prompt: string;
}

export interface CommandAutoFillSpec {
  command: string;
  label: string;
  kind: AgentCommand["kind"];
  /** Auto-filled default prompt when the command is selected without an image. */
  defaultPrompt: string;
  /** Up to 3 ready-to-run quick prompts shown as 1-tap Telegram buttons & UI chips. */
  quickPrompts: CommandQuickPrompt[];
  /** Instruction sent to the Vision LLM when an image is attached with this command so it reads the image and auto-fills a tailored prompt. */
  imagePromptTask: string;
}

const SPECS: Record<string, CommandAutoFillSpec> = {
  describe: {
    command: "describe",
    label: "Describe & Analyze Image",
    kind: "describe",
    defaultPrompt:
      "Describe this image in rich detail — identify subjects, scene, lighting, colors, composition, any visible text or numbers, and key takeaways.",
    quickPrompts: [
      { label: "Full Visual Breakdown", prompt: "Describe this image in detail: subjects, setting, lighting, composition, mood, and any visible text or numbers." },
      { label: "Extract Prompt Style", prompt: "Analyze this image and write a detailed reusable AI image-generation prompt capturing its exact subject, style, camera angle, lighting, and palette." },
      { label: "Read Chart / UI", prompt: "Read every label, number, metric, and trend visible in this screenshot or chart and summarize the key insights." },
    ],
    imagePromptTask:
      "Inspect this image closely and craft a single, rich, ready-to-use prompt that captures the exact subjects, setting, text/numbers, style, lighting, and key visual details to describe or recreate it.",
  },
  ocr: {
    command: "ocr",
    label: "Extract Text & Tables (OCR)",
    kind: "describe",
    defaultPrompt:
      "Extract all printed and handwritten text verbatim from this image, preserve tables in Markdown, and summarize key fields (names, dates, totals, IDs).",
    quickPrompts: [
      { label: "Verbatim Text OCR", prompt: "Transcribe every visible word, number, and symbol from this image accurately without omitting anything." },
      { label: "Invoice / Receipt Fields", prompt: "Extract vendor, invoice number, date, line items as a Markdown table, tax, and total amount from this document." },
      { label: "Notes -> Clean Summary", prompt: "Read all handwritten or printed notes in this image, fix OCR typos, and organize them into clean bullet points." },
    ],
    imagePromptTask:
      "Inspect this document/image and write a targeted OCR extraction prompt naming the exact document type you see (e.g. receipt, invoice, code screenshot, ID, handwritten notes, table) and the specific fields, sections, or tables to transcribe verbatim.",
  },
  text: {
    command: "text",
    label: "Read Visible Text",
    kind: "describe",
    defaultPrompt: "Extract and transcribe all visible text, labels, numbers, and captions from this image accurately.",
    quickPrompts: [
      { label: "All Visible Text", prompt: "Transcribe all text and numbers visible in this image cleanly." },
      { label: "Translate Image Text", prompt: "Read all visible text in this image and translate it naturally into English." },
    ],
    imagePromptTask:
      "Read this image and generate a concise prompt specifying the visible text blocks, language, and layout to extract cleanly.",
  },
  thumbnail: {
    command: "thumbnail",
    label: "YouTube Thumbnail (16:9)",
    kind: "image",
    defaultPrompt:
      "High-CTR 16:9 YouTube gaming live stream thumbnail with dramatic cinematic lighting, bold readable title typography, and expressive foreground subject",
    quickPrompts: [
      { label: "Gaming Live Stream", prompt: "Epic 16:9 gaming live stream thumbnail, dramatic red-gold rim lighting, bold LIVE badge and punchy title text" },
      { label: "Tech / Review Video", prompt: "Clean high-contrast 16:9 YouTube tech review thumbnail, crisp studio lighting, bold 3-word hook headline" },
      { label: "Podcast / Vlog", prompt: "Warm cinematic 16:9 YouTube podcast thumbnail with blurred studio bokeh, high contrast face lighting, bold short title" },
    ],
    imagePromptTask:
      "Look at the subject, expression, outfit, logo, or game art in this reference image and write a ready-to-generate 16:9 YouTube thumbnail prompt that keeps this exact subject/person prominent on the right or left side, adds dramatic studio lighting, complementary cinematic background, and bold 2-4 word thumbnail typography.",
  },
  remix: {
    command: "remix",
    label: "Remix / Edit Image",
    kind: "image",
    defaultPrompt: "Keep the same layout and background, upgrade lighting to dramatic cinematic rim glow, and sharpen text contrast",
    quickPrompts: [
      { label: "Swap Subject Photo", prompt: "Keep the exact layout, typography, and background, and replace the person with my attached reference photo naturally" },
      { label: "Boost Contrast & Glow", prompt: "Enhance lighting with vibrant neon rim glow, deeper shadows, and crisper foreground separation" },
      { label: "Cleaner Bold Text", prompt: "Keep the scene identical but make the title text bolder, larger, and easier to read on mobile" },
    ],
    imagePromptTask:
      "Inspect this image and write a specific, high-impact visual remix/edit prompt describing exactly what to preserve and what cinematic lighting, composition, color grade, or subject refinement to apply.",
  },
  banner: {
    command: "banner",
    label: "Channel / Social Banner",
    kind: "image",
    defaultPrompt: "Ultra-wide cinematic channel banner with centered brand identity, sleek dark neon gradients, and clean safe-zone typography",
    quickPrompts: [
      { label: "YouTube Gaming Banner", prompt: "Sleek 16:9 gaming channel banner with neon violet-cyan accents, centered channel name, and clean dark backdrop" },
      { label: "LinkedIn / X Header", prompt: "Minimalist executive personal-brand header banner with subtle geometric gradient and clean typography" },
    ],
    imagePromptTask:
      "Look at the person, logo, or colors in this image and write a wide banner design prompt incorporating this exact visual identity and color palette with clean centered safe-zone typography.",
  },
  poster: {
    command: "poster",
    label: "Event / Promo Poster (3:4)",
    kind: "image",
    defaultPrompt: "Bold vertical 3:4 promotional poster with dramatic studio lighting, eye-catching focal subject, and crisp headline hierarchy",
    quickPrompts: [
      { label: "Flash Sale Promo", prompt: "High-impact 3:4 promotional sale poster, bold typography, warm studio lighting, clean product spotlight" },
      { label: "Event / Launch Poster", prompt: "Cinematic 3:4 launch event poster with dramatic spotlight, modern geometric layout, bold headline" },
    ],
    imagePromptTask:
      "Inspect this image and write a bold vertical 3:4 promotional poster prompt featuring this exact subject/product with professional studio lighting, complementary backdrop, and clear poster headline layout.",
  },
  reel: {
    command: "reel",
    label: "Reel / Shorts Cover (9:16)",
    kind: "image",
    defaultPrompt: "Scroll-stopping vertical 9:16 Instagram Reel / YouTube Shorts cover with punchy visual hook and centered mobile-safe title",
    quickPrompts: [
      { label: "Viral Hook Cover", prompt: "Vibrant 9:16 Reels cover with cinematic close-up lighting, subtle dark vignette, and bold 3-word center headline" },
      { label: "Tutorial Cover", prompt: "Clean modern 9:16 Shorts cover with crisp lighting, high-contrast badge, and readable mobile-safe text" },
    ],
    imagePromptTask:
      "Look at this image and write a scroll-stopping 9:16 vertical Reel/Shorts cover prompt centered on this exact subject with mobile-safe framing, crisp rim light, and punchy short hook text.",
  },
  story: {
    command: "story",
    label: "Instagram Story (9:16)",
    kind: "image",
    defaultPrompt: "Modern vertical 9:16 Instagram Story graphic with editorial typography, clean brand palette, and high contrast",
    quickPrompts: [
      { label: "Announcement Story", prompt: "Stylish 9:16 announcement story graphic with soft dark gradient, crisp accent frame, and clear callout text" },
      { label: "Product Drop Story", prompt: "Luxury 9:16 product drop story graphic with dramatic studio spotlight and minimal badge" },
    ],
    imagePromptTask:
      "Inspect this image and write a stylish 9:16 vertical Story graphic prompt showcasing this exact subject/item with clean editorial layout and complementary palette.",
  },
  logo: {
    command: "logo",
    label: "Brand Logo / Emblem",
    kind: "image",
    defaultPrompt: "Minimalist geometric vector brand logo mark, balanced symmetry, bold silhouette, clean flat background",
    quickPrompts: [
      { label: "Minimal Tech Logo", prompt: "Minimalist geometric vector logo mark for a modern AI tech brand, sharp edges, monochrome with violet accent" },
      { label: "Esports / Creator Mascot", prompt: "Bold modern esports emblem logo with sharp vector lines, fierce silhouette, and vibrant neon trim" },
    ],
    imagePromptTask:
      "Analyze the shapes, colors, or concept in this image and write a clean minimalist vector logo design prompt inspired by this exact visual motif.",
  },
  avatar: {
    command: "avatar",
    label: "Creator Profile Picture (1:1)",
    kind: "image",
    defaultPrompt: "Crisp 1:1 creator profile picture portrait with soft neon rim lighting, studio backdrop, and sharp eye focus",
    quickPrompts: [
      { label: "Studio Neon Portrait", prompt: "Clean 1:1 creator avatar portrait with vibrant cyan-purple rim lighting, dark studio background, sharp focus" },
      { label: "Illustrated Mascot PFP", prompt: "Stylized 3D illustrated creator avatar portrait, friendly expression, clean studio lighting" },
    ],
    imagePromptTask:
      "Inspect the person or character in this image and write a crisp 1:1 profile avatar prompt preserving their likeness while upgrading to studio neon rim lighting and a clean contrasting backdrop.",
  },
  product: {
    command: "product",
    label: "Product Studio Shot",
    kind: "image",
    defaultPrompt: "Commercial e-commerce studio product photography with softbox reflections, subtle shadow on matte slate surface, 8k detail",
    quickPrompts: [
      { label: "Luxury Dark Studio", prompt: "Commercial product shot resting on matte dark slate, dramatic warm rim light, subtle reflection, ultra-sharp" },
      { label: "Bright Lifestyle Table", prompt: "Bright airy editorial product shot on travertine stone with natural morning sunlight shadows" },
    ],
    imagePromptTask:
      "Identify the exact product, label, material, and colors in this image and write a commercial studio product-photography prompt keeping the product faithful while placing it in a high-converting studio setting.",
  },
  ad: {
    command: "ad",
    label: "Ad Creative Graphic",
    kind: "image",
    defaultPrompt: "High-converting social ad creative with clean product focal point, bold offer callout badge, and crisp modern layout",
    quickPrompts: [
      { label: "Product Offer Ad", prompt: "Clean 1:1 performance marketing ad graphic with studio product spotlight, bold discount pill, and modern contrast" },
      { label: "SaaS Feature Ad", prompt: "Crisp dark-mode SaaS ad creative with glowing dashboard accent, clear headline space, and sharp hierarchy" },
    ],
    imagePromptTask:
      "Inspect the product or brand visual in this image and write a high-converting social ad creative prompt highlighting this exact subject with clean focal hierarchy and modern studio lighting.",
  },
  imagine: {
    command: "imagine",
    label: "Generate Custom Image",
    kind: "image",
    defaultPrompt: "Cinematic ultra-detailed illustration with dramatic golden-hour lighting, rich depth of field, and crisp composition",
    quickPrompts: [
      { label: "Cinematic Sci-Fi Scene", prompt: "Cinematic futuristic skyline at dusk with glowing holographic reflections, volumetric fog, 35mm film look" },
      { label: "Editorial Illustration", prompt: "Clean isometric editorial illustration of an AI studio workspace with warm amber and indigo lighting" },
    ],
    imagePromptTask:
      "Analyze this image and write a vivid, detailed image-generation prompt inspired by its subject, artistic style, lighting, and atmosphere.",
  },
  cover: {
    command: "cover",
    label: "Post / Article Cover",
    kind: "image",
    defaultPrompt: "Clean modern 16:9 blog and social post cover artwork with bold geometric accents and balanced typography space",
    quickPrompts: [
      { label: "Modern Tech Cover", prompt: "Sleek 16:9 article cover with abstract dark violet glass shapes and soft cyan glow" },
    ],
    imagePromptTask:
      "Read this image and write a polished 16:9 cover artwork prompt matching its theme, subject, and color mood.",
  },
  stock: {
    command: "stock",
    label: "NSE / BSE / MSE Stock Quote",
    kind: "market",
    defaultPrompt: "RELIANCE detailed NSE & BSE live price, day change, 52-week range, volume, and latest corporate cues",
    quickPrompts: [
      { label: "RELIANCE NSE/BSE", prompt: "RELIANCE detailed NSE & BSE live price, day high/low, 52W range, and latest news" },
      { label: "TCS Live Quote", prompt: "TCS single live price on NSE & BSE with day change" },
      { label: "HDFCBANK Report", prompt: "HDFCBANK live NSE/BSE price, key ratios, and latest corporate updates" },
    ],
    imagePromptTask:
      "Read the stock ticker, company name, chart timeframe, or portfolio table in this image and write a concise /stock query asking for live NSE/BSE/MSE prices, key levels, and analysis for the exact ticker(s) shown.",
  },
  market: {
    command: "market",
    label: "Live Market Overview",
    kind: "market",
    defaultPrompt: "Today's NIFTY 50, SENSEX, BANK NIFTY, INDIA VIX live snapshot and top Indian market cues",
    quickPrompts: [
      { label: "India Indices Live", prompt: "NIFTY 50, SENSEX, BANK NIFTY, and INDIA VIX live snapshot with top sector movers" },
      { label: "Top Gainers & News", prompt: "Today's top NSE/BSE gainers, losers, and key institutional cues" },
    ],
    imagePromptTask:
      "Read the market index, watchlist, or chart shown in this image and write a concise market analysis query referencing the exact indices or stocks visible.",
  },
  compare: {
    command: "compare",
    label: "Compare Side by Side",
    kind: "market",
    defaultPrompt: "Compare TCS vs INFY vs WIPRO live prices, % change, 52W range, and key catalysts side by side",
    quickPrompts: [
      { label: "TCS vs INFY vs WIPRO", prompt: "Compare TCS, INFY, and WIPRO live NSE/BSE prices and momentum side by side" },
      { label: "HDFCBANK vs ICICIBANK", prompt: "Compare HDFCBANK and ICICIBANK live quotes, 52W range, and latest news" },
    ],
    imagePromptTask:
      "Identify the items, tickers, or options visible in this image and write a concise side-by-side comparison prompt comparing them on key metrics.",
  },
  brief: {
    command: "brief",
    label: "Daily Intelligence Brief",
    kind: "brief",
    defaultPrompt: "Today's executive daily briefing with top live updates, key metrics, and actionable takeaways",
    quickPrompts: [
      { label: "Today's Top Brief", prompt: "Deliver today's top live briefing with key headlines, numbers, and closing analysis" },
    ],
    imagePromptTask:
      "Look at the topic, headlines, or data shown in this image and write a daily briefing prompt summarizing live updates and implications around it.",
  },
  search: {
    command: "search",
    label: "Live Web Search",
    kind: "search",
    defaultPrompt: "Latest verified news, official updates, and key numbers on ",
    quickPrompts: [
      { label: "Latest AI Launches", prompt: "Latest major AI model releases and developer announcements this week" },
      { label: "India Tech & Markets", prompt: "Top Indian tech, startup, and NSE/BSE market headlines today" },
    ],
    imagePromptTask:
      "Identify the main product, person, landmark, headline, error message, or entity in this image and write a precise web-search query to find verified up-to-date information about it.",
  },
  code: {
    command: "code",
    label: "Write Clean Code",
    kind: "chat",
    defaultPrompt: "Write clean, production-ready TypeScript code with error handling and a brief usage example for ",
    quickPrompts: [
      { label: "API Helper (TS)", prompt: "Write a typed TypeScript fetch helper with retry, timeout, and JSON error parsing" },
      { label: "Python Script", prompt: "Write a clean Python script with argparse and type hints to parse a CSV and summarize totals" },
    ],
    imagePromptTask:
      "Read the UI mockup, flowchart, algorithm, or code screenshot in this image and write a precise coding prompt asking to implement the exact component, function, or fix shown.",
  },
  review: {
    command: "review",
    label: "Code Review & Debug",
    kind: "chat",
    defaultPrompt: "Review this code for bugs, security risks, edge cases, and performance fixes — list highest-priority issues first:\n",
    quickPrompts: [
      { label: "Find Bugs & Fixes", prompt: "Inspect my code for bugs, race conditions, and security issues and provide the corrected snippet." },
    ],
    imagePromptTask:
      "Transcribe the exact code or error stack trace visible in this screenshot and write a direct code-review / debugging prompt focused on fixing the exact issue shown.",
  },
  explain: {
    command: "explain",
    label: "Explain Simply",
    kind: "chat",
    defaultPrompt: "Explain this concept step by step in clear plain language with one real-world example: ",
    quickPrompts: [
      { label: "Step-by-Step + Example", prompt: "Explain this simply from first principles with a concrete example and key takeaways." },
    ],
    imagePromptTask:
      "Read the diagram, formula, slide, or chart in this image and write a clear explanation prompt referencing its exact labels and concepts.",
  },
  solve: {
    command: "solve",
    label: "Solve Step by Step",
    kind: "chat",
    defaultPrompt: "Solve this problem step by step, verify each calculation, and state the final answer clearly on its own line: ",
    quickPrompts: [
      { label: "Full Worked Solution", prompt: "Solve this step by step with clear reasoning and highlight the final verified answer." },
    ],
    imagePromptTask:
      "Read every equation, number, diagram label, and question from this image and write a clean step-by-step problem-solving prompt containing the exact problem statement.",
  },
  translate: {
    command: "translate",
    label: "Translate Text",
    kind: "chat",
    defaultPrompt: "Translate naturally to English (preserving tone, names, and numbers): ",
    quickPrompts: [
      { label: "Translate -> English", prompt: "Translate this accurately into natural English while preserving meaning and formatting." },
      { label: "Translate -> Hindi", prompt: "Translate this naturally into Hindi (Devanagari) keeping technical terms clear." },
    ],
    imagePromptTask:
      "Read all visible text in this image, note its source language, and write a ready-to-run translation prompt containing the extracted text to translate into clear English.",
  },
  summarize: {
    command: "summarize",
    label: "Summarize Key Points",
    kind: "chat",
    defaultPrompt: "Summarize the key points, figures, and action items in 5 crisp bullet points: ",
    quickPrompts: [
      { label: "5-Bullet Executive Summary", prompt: "Summarize into 5 concise bullets with key numbers, decisions, and next steps." },
    ],
    imagePromptTask:
      "Read the document, article, or slide in this image and write a concise summarization prompt capturing its exact subject, key figures, and sections to distill.",
  },
  fix: {
    command: "fix",
    label: "Fix Grammar & Clarity",
    kind: "chat",
    defaultPrompt: "Fix grammar, spelling, and clarity while keeping my original tone and meaning: ",
    quickPrompts: [
      { label: "Polish & Fix Grammar", prompt: "Correct grammar, spelling, and flow cleanly without changing the meaning." },
    ],
    imagePromptTask:
      "Read the written text in this image and write a proofreading prompt containing the text to polish for grammar and clarity.",
  },
  post: {
    command: "post",
    label: "Draft Social Post",
    kind: "chat",
    defaultPrompt: "Write an engaging, punchy social media post with a strong hook and 3 relevant hashtags about ",
    quickPrompts: [
      { label: "LinkedIn Post", prompt: "Draft a crisp LinkedIn post with a 1-line hook, 3 concise insights, and a question CTA." },
      { label: "X / Twitter Thread", prompt: "Write a punchy 3-tweet thread with strong opening hook and clear takeaway." },
    ],
    imagePromptTask:
      "Describe what is happening in this image and write a ready-to-use social media post prompt referencing the exact visual highlight, mood, and call to action.",
  },
  email: {
    command: "email",
    label: "Draft Professional Email",
    kind: "chat",
    defaultPrompt: "Draft a concise, polite professional email with a clear subject line and call to action about ",
    quickPrompts: [
      { label: "Follow-Up Email", prompt: "Draft a crisp polite follow-up email with a clear subject line and 1-sentence next step." },
    ],
    imagePromptTask:
      "Inspect the document, quote, or screenshot in this image and write a concise email-drafting prompt referencing the exact details, dates, or action items visible.",
  },
  caption: {
    command: "caption",
    label: "Write Scroll-Stopping Caption",
    kind: "chat",
    defaultPrompt: "Write 3 engaging social captions (short punchy, storytelling, and CTA-focused) with relevant hashtags for ",
    quickPrompts: [
      { label: "3 Caption Variants", prompt: "Write 3 social captions (short hook, casual story, and question CTA) with 5 focused hashtags." },
    ],
    imagePromptTask:
      "Inspect the subject, vibe, and details in this image and write a prompt asking for 3 scroll-stopping captions tailored to this exact photo.",
  },
};

function cleanCommandName(raw: string): string {
  return raw.trim().replace(/^\/+/, "").split(/[\s@]/)[0]!.toLowerCase();
}

/**
 * Returns the curated auto-fill spec for any built-in OR custom command, so every command in Telegram,
 * Playground, and the AI Agent Wizard has smart auto-fill prompts + image-to-prompt instructions.
 */
export function getCommandAutoFill(
  rawCommand: string,
  kind: AgentCommand["kind"] = "chat",
  customInstruction?: string,
  customDescription?: string,
): CommandAutoFillSpec {
  const command = cleanCommandName(rawCommand) || "ask";
  const builtIn = SPECS[command];
  if (builtIn) {
    if (customInstruction && customInstruction.trim().length > 10 && kind === "describe") {
      return {
        ...builtIn,
        defaultPrompt: customInstruction.trim(),
      };
    }
    return builtIn;
  }

  const niceLabel = customDescription?.trim() || `Run /${command}`;
  const hint = customInstruction?.trim() || customDescription?.trim() || command.replace(/_/g, " ");

  if (kind === "image") {
    return {
      command,
      label: niceLabel,
      kind,
      defaultPrompt: `High-detail visual for ${hint}, cinematic lighting, crisp composition, and balanced framing`,
      quickPrompts: [
        { label: "Cinematic Studio", prompt: `Cinematic studio visual for ${hint}, dramatic lighting, crisp focal subject` },
        { label: "Clean Modern Graphic", prompt: `Clean modern graphic design for ${hint}, high contrast, sharp typography` },
      ],
      imagePromptTask: `Look closely at this reference image and write a ready-to-generate image prompt for /${command} (${hint}) incorporating the exact subject, style, and colors from the photo.`,
    };
  }

  if (kind === "describe") {
    return {
      command,
      label: niceLabel,
      kind,
      defaultPrompt: customInstruction?.trim() || `Analyze this image for ${hint}: extract exact visible text, numbers, key details, and structured takeaways.`,
      quickPrompts: [
        { label: "Detailed Analysis", prompt: `Analyze this image carefully for ${hint} with structured headings and exact visible text.` },
        { label: "Extract Key Data", prompt: `Extract all important text, labels, numbers, and structured fields from this image for ${hint}.` },
      ],
      imagePromptTask: `Inspect this image closely and craft a targeted visual analysis prompt for /${command} (${hint}) referencing the exact objects, visible text, and details present.`,
    };
  }

  if (kind === "search" || kind === "market" || kind === "brief") {
    return {
      command,
      label: niceLabel,
      kind,
      defaultPrompt: `Latest verified live updates, key metrics, and analysis for ${hint}`,
      quickPrompts: [
        { label: "Latest Live Update", prompt: `Find the latest verified news, numbers, and takeaways on ${hint}` },
        { label: "Deep Breakdown", prompt: `Give a structured breakdown with live data, comparisons, and analysis on ${hint}` },
      ],
      imagePromptTask: `Read the entities, names, tickers, or text shown in this image and write a concise live-search query for /${command} (${hint}) focused on what is shown.`,
    };
  }

  return {
    command,
    label: niceLabel,
    kind: "chat",
    defaultPrompt: customInstruction?.trim()
      ? `${customInstruction.trim()}`
      : `Help me with ${hint} — give a clear, structured, ready-to-use answer.`,
    quickPrompts: [
      { label: "Quick Answer", prompt: `Give a concise, structured response for ${hint}.` },
      { label: "Detailed Breakdown", prompt: `Give a thorough step-by-step breakdown with examples for ${hint}.` },
    ],
    imagePromptTask: `Read this image carefully (including any visible text, labels, objects, or UI) and auto-generate a ready-to-run prompt for /${command} (${hint}) grounded in what is shown in the image.`,
  };
}

export function getQuickPromptsForCommand(
  rawCommand: string,
  kind: AgentCommand["kind"] = "chat",
  customInstruction?: string,
  customDescription?: string,
): CommandQuickPrompt[] {
  return getCommandAutoFill(rawCommand, kind, customInstruction, customDescription).quickPrompts;
}

/** Curated `/` slash-command picker list shown in Playground & Preview when the user types `/` or clicks Commands. */
export const ALL_SLASH_COMMAND_SUGGESTIONS: CommandAutoFillSpec[] = [
  SPECS.describe!,
  SPECS.ocr!,
  SPECS.thumbnail!,
  SPECS.remix!,
  SPECS.banner!,
  SPECS.poster!,
  SPECS.reel!,
  SPECS.product!,
  SPECS.logo!,
  SPECS.imagine!,
  SPECS.stock!,
  SPECS.market!,
  SPECS.search!,
  SPECS.summarize!,
  SPECS.translate!,
  SPECS.code!,
  SPECS.review!,
  SPECS.explain!,
  SPECS.caption!,
  SPECS.post!,
];
