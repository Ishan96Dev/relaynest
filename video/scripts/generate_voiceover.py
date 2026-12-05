import asyncio
import json
import os
import edge_tts
from mutagen.mp3 import MP3

VOICE = "en-US-AndrewNeural"
RATE = "+3%"

SCENES = [
    {
        "id": "intro",
        "title": "Meet RelayNest",
        "text": (
            "Welcome to RelayNest — your all-in-one workspace to build, automate, "
            "and manage Telegram bots and AI agents with Google sign-in, OpenAI, Gemini, and NVIDIA models."
        ),
    },
    {
        "id": "dashboard",
        "title": "Overview & Cross-Device Alerts",
        "text": (
            "Start on your live Overview dashboard. Track active bots, incoming messages, "
            "and instant alerts through your header bell, email, and native Windows, Android 16, and iOS browser notifications."
        ),
    },
    {
        "id": "telegram",
        "title": "My Bots & Two-Way Sync",
        "text": (
            "Inside My Bots, connect your Telegram bot in seconds. RelayNest syncs your bot "
            "profile automatically, stays in lockstep with Telegram, and records full bot lifecycle history."
        ),
    },
    {
        "id": "manageBot",
        "title": "Commands & Auto-Fill",
        "text": (
            "Customize every bot's profile, slash commands, and replies. Smart command auto-fill "
            "for slash describe, slash O C R, and slash thumbnail even reads uploaded photos to draft prompts automatically."
        ),
    },
    {
        "id": "templates",
        "title": "Bot & Creative Studios",
        "text": (
            "Launch faster with templates for Customer Support, FAQs, market research, and Creative Studios — "
            "upload a reference photo to generate YouTube thumbnails, posters, and slash remix edits."
        ),
    },
    {
        "id": "workflow",
        "title": "Visual Automations",
        "text": (
            "Design custom bot flows visually inside Automations. Combine triggers, smart branches, "
            "scheduled updates, and interactive reply buttons, then inspect every run inside Executions."
        ),
    },
    {
        "id": "aiStudio",
        "title": "Models, OCR & API Keys",
        "text": (
            "Explore active OpenAI G P T 6, Gemini 4, O C R, and NVIDIA models in the Model Catalog. "
            "Verify your own paid API keys live with instant status badges and test prompts in Model Playground."
        ),
    },
    {
        "id": "aiAgent",
        "title": "Knowledge Base & Agentic AI",
        "text": (
            "Add PDFs, guides, or websites to your Knowledge Base with resilient scraping recovery, "
            "then launch Agentic AI bots that deliver grounded answers and structured closing analysis on Telegram."
        ),
    },
    {
        "id": "analytics",
        "title": "INR/USD Analytics & Spend Limits",
        "text": (
            "Track tokens and charges in INR and USD inside Analytics. Set hard monthly spend limits "
            "for paid models so usage stops automatically with email, in-app, browser, and Telegram alerts."
        ),
    },
    {
        "id": "integrationsApi",
        "title": "APIs, Swagger UI & CI/CD Releases",
        "text": (
            "Connect Slack, Discord, and signed webhooks in Integrations, generate scoped A P I keys, "
            "test live calls in Swagger U I, and ship synced GitHub releases automatically with detailed changelogs."
        ),
    },
    {
        "id": "closer",
        "title": "Start Free Today",
        "text": (
            "Everything you need to run Telegram support, workflows, creative studios, and AI assistants across desktop, Android, and iOS. "
            "Create your first bot free on RelayNest today."
        ),
    },
]


async def synth_scene(scene: dict, out_dir: str) -> dict:
    mp3_path = os.path.join(out_dir, f"vo-{scene['id']}.mp3")
    spoken = scene["text"].replace(" — ", ", ")
    words = []
    audio_chunks = bytearray()

    for attempt in range(4):
        try:
            words = []
            audio_chunks = bytearray()
            communicate = edge_tts.Communicate(spoken, VOICE, rate=RATE, boundary="WordBoundary")
            async for chunk in communicate.stream():
                if chunk["type"] == "audio":
                    audio_chunks.extend(chunk["data"])
                elif chunk["type"] == "WordBoundary":
                    start_ms = round(chunk["offset"] / 10_000)
                    dur_ms = round(chunk["duration"] / 10_000)
                    words.append({
                        "text": chunk["text"],
                        "startMs": start_ms,
                        "endMs": start_ms + max(dur_ms, 80),
                    })
            if len(audio_chunks) > 0:
                break
        except Exception as exc:
            if attempt == 3:
                raise exc
            await asyncio.sleep(1.2 * (attempt + 1))

    with open(mp3_path, "wb") as f:
        f.write(audio_chunks)

    for i in range(len(words) - 1):
        if words[i]["endMs"] < words[i + 1]["startMs"] and (words[i + 1]["startMs"] - words[i]["endMs"]) < 140:
            words[i]["endMs"] = words[i + 1]["startMs"]

    info = MP3(mp3_path).info
    duration_ms = round(info.length * 1000)

    return {
        "id": scene["id"],
        "title": scene["title"],
        "text": scene["text"],
        "audioFile": f"audio/vo-{scene['id']}.mp3",
        "durationMs": duration_ms,
        "words": words,
    }


async def main() -> None:
    out_dir = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "public", "audio"))
    manifest_path = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "src", "data", "vo-manifest.json"))
    os.makedirs(out_dir, exist_ok=True)
    os.makedirs(os.path.dirname(manifest_path), exist_ok=True)

    results = []
    for scene in SCENES:
        res = await synth_scene(scene, out_dir)
        print(f"Synthesized {res['id']}: {res['durationMs']}ms, {len(res['words'])} words")
        results.append(res)

    with open(manifest_path, "w", encoding="utf-8") as f:
        json.dump(results, f, indent=2)
    print(f"Wrote manifest -> {manifest_path}")


if __name__ == "__main__":
    asyncio.run(main())
