# J.A.R.V.I.S. — a talking second brain

An Iron Man style HUD and a 3D galaxy of your markdown notes, both of which you can talk to. Ask a question out loud and JARVIS answers from your notes in a dry British butler's voice. Say "remember that…" and a new star is born. It runs on Python's standard library plus one web page: no pip, no npm, no build step.

**Two views, one button** (or press `G`):

- **HUD** is where you land after the boot sequence: the reactor core, your latest work, and this machine's vitals. Scroll and the reactor comes apart while you go through your projects, your timeline and your skills.
- **Galaxy** has one star per note, with you in the middle. Ask something there and the camera flies to the note the answer came from.

Every number on screen is real: dates come from your notes and GitHub, the gauges are measured, and the bars count your own notes.

## Start it

You need Python 3.9+ (no packages to install) and Chrome or Edge. On Windows, double-click **`start-jarvis.bat`**. Or, from this folder:

```
python server.py --open
```

Then use **Chrome or Edge** at http://localhost:4700 and click **Engage**. The click is what lets the browser play JARVIS's voice.

## Use it anywhere: GitHub Pages + Render

- **The page** is published to **https://rahul9994.github.io/Vibing-projects/jarvis/** by `.github/workflows/pages.yml` on every push.
- **The brain** (`server.py`, holding your API keys) runs on **Render's free tier**, set up from `render.yaml` in the repo root.

**Set up Render once (about 5 minutes):**

1. Go to [render.com](https://render.com), sign in with GitHub, then choose **New + → Blueprint** and pick `Rahul9994/Vibing-projects`. Render reads `render.yaml` and proposes a free web service called **rahul9994-jarvis**.
2. When it asks for the secret values, paste your **`GROQ_API_KEY`** and **`OPENROUTER_API_KEY`** into Render's form. `GITHUB_TOKEN` is optional (see below); leave it blank for now. Then click **Apply**.
3. Wait until the service says **Live**. Its address will be `https://rahul9994-jarvis.onrender.com`. The name was free on 2026-10-03; if Render adds a suffix, use the address it shows.
4. In the service, open **Environment** and reveal **`JARVIS_ACCESS_KEY`**. Render generated it, and it's your **passphrase**.
5. Open the page, click the **link icon** at the top right, and enter the brain's URL and the passphrase. Each browser remembers them, so you do this once per device. Once the URL is final, putting it in `viewer/config.js` saves typing it on new devices.

**Good to know:**

- **Naps:** Render's free tier sleeps after about 15 idle minutes. The first question after a nap takes up to a minute, and JARVIS says "waking up…" while it waits.
- **Security:** the passphrase protects your free model allowances from strangers. Wrong guesses are rate-limited, and only `https://rahul9994.github.io` may call the brain from a browser. Your keys only ever live in Render's settings and your Windows environment, never in the repo.
- **Keeping "remember that…" notes:** Render's free disk is wiped on every restart. To keep notes made by voice, create a [fine-grained token](https://github.com/settings/personal-access-tokens/new) with access to **only** `Vibing-projects` and the permission **Contents: Read and write**, and put it in Render's `GITHUB_TOKEN`. JARVIS then commits each capture to `JARVIS/notes/captures/`, pulls them back on restart, and the Pages galaxy picks them up on its next publish.
- **Default URL:** `viewer/config.js` points at `https://rahul9994-jarvis.onrender.com`, verified as this JARVIS. Only ever put an address there that you have confirmed is yours.
- **Privacy:** this repo is public, so everything in `notes/` is public too. Keep private notes out of this repo.

## Give it a brain: free models

JARVIS works out of the box as an **offline librarian**: it finds the right note and reads the most relevant line from it. For real answers with wit it uses **free models from Groq (first) and OpenRouter (backup)**.

Run this once in PowerShell, typing your own keys. Never paste them into a chat window.

```
setx GROQ_API_KEY "gsk_your-groq-key"
setx OPENROUTER_API_KEY "sk-or-your-openrouter-key"
```

You don't need to restart anything: JARVIS reads keys from your Windows user environment on every question. Environment variables are safer than putting keys in `config.json`, because this folder syncs to OneDrive. Check that everything works with `python brain.py --test`. Note that it uses one free request per model it tests.

**Groq is first** because it's very fast: answers took 0.3–1.4 s in testing on 2026-10-03, against 6–40 s on OpenRouter and its free plan is generous. Each model allows 1,000 requests and 200,000 tokens a day, at 30 requests and 8,000 tokens a minute. Each model is told to think briefly or not at all, and to keep its thinking out of the reply (`reasoning_effort` and `include_reasoning` in `config.json`).

| Order | Provider · model | Notes |
|---|---|---|
| 1 | Groq · `openai/gpt-oss-120b` | **0.3–1.4 s** in testing; richest, wittiest answers; reasoning effort `low` |
| 2 | Groq · `qwen/qwen3.8-27b` | **0.4–1.3 s**; concise; reasoning off |
| 3 | Groq · `openai/gpt-oss-20b` | **0.6–0.7 s**; solid backup |
| 4 | OpenRouter · `qwen/qwen3.8-27b:free` | best OpenRouter model in testing, about 2–10 s, cites sources |
| 5 | OpenRouter · `nvidia/nemotron-3-super-120b-a12b:free` | very good, wittiest, 3–16 s |
| 6 | OpenRouter · `google/gemma-4-31b-it:free` | backup (was rate-limited during testing) |
| 7 | OpenRouter · `nvidia/nemotron-3-ultra-550b-a55b:free` | excellent but slow (up to 40 s) |

Left out on purpose:
- `inkling` and `inkling-small` only work inside approved coding apps.
- `openrouter/free` read its raw reasoning out as the answer.
- `apodex` and `dots` returned empty replies.
- $0 models without `:free` can start charging.

**Daily limits work differently per provider:**
- **Groq** limits each model separately. If one model hits its cap, only that model is skipped for an hour.
- **OpenRouter** shares one allowance across all models (see below), so hitting it pauses all of OpenRouter until the reset.
- Each question tries **at most 2 models per provider and 4 in total**, so a Groq outage falls straight through to OpenRouter.

**OpenRouter's allowance: 50 requests per day.** OpenRouter's free tier allows 50 free-model requests per UTC day, resetting at 5:30 am IST. The connection panel (link icon) shows what's left. To make that go further, JARVIS:
- starts each question with whichever model answered last time;
- skips a model for 90 seconds after it fails, and gives a stalled model 22 seconds before moving on;
- when the daily cap is reached, stops calling OpenRouter until it resets and relies on Groq, or the index if Groq is busy too.

**OpenCode Zen.** Your Zen key works, but Zen's free models refuse outside the OpenCode app ("free tier can only be used from within OpenCode"). Its `models` list is therefore empty. Adding paid Zen model IDs would work, but those are billed.

- **Free models change often.** `python brain.py --free` lists what's free right now (it uses no requests); edit `providers.openrouter.models` to match.
- **Privacy:** free endpoints may log prompts, and some use them for training. Your questions and the matching note text are sent to the provider. That's fine for these notes, which are public anyway; think before pointing it at private ones.

**Other brains** (optional, for later in the chain):

| Brain | Needs |
|---|---|
| `anthropic`: Claude (`claude-opus-5-5`, effort `low`, with server-side refusal fallback) | `setx ANTHROPIC_API_KEY "sk-ant-..."` |
| `claude-cli`: `claude -p` on your Claude Code subscription | `claude` on PATH |
| `ollama`: a local model, free and private | `ollama pull llama3.2`, then set `"ollama_model": "llama3.2"` |

## Your notes

The notes in `notes/` are about Rahul: 56 of them, written from his public GitHub repositories and portfolio on 2 January 2027. Each folder is a constellation. Edit them, add more, or point JARVIS somewhere else.

A note is a markdown file. `[[Another note]]` links two notes. A few optional lines at the top let the HUD show it properly:

```
---
kind: project            (or profile, skill, experience, learning)
repo: https://github.com/Rahul9994/solaris
live: https://rahul9994.github.io/solaris/
created: 2026-10-23      (places it on the timeline)
updated: 2026-10-24      (used by "Latest work")
language: TypeScript
featured: 3              (puts it on the project wheel, in this order)
image: solaris           (viewer/img/solaris.webp; 880 × 550 works well)
line: One sentence for its card.
---
```

Exactly one note should have `kind: profile`. That's you: the star in the middle, and how JARVIS answers "who am I?".

To use another folder, such as an Obsidian vault, set `"notes_dir"` in `config.json` with forward slashes, e.g. `"C:/Users/rockz/Documents/Vault"`, and restart. Notes are indexed on every start; `python build.py` does it by hand.

## Voices

Click the voice name at the top right, or press `V`. All of them are free.

| Kind | How it runs | Good to know |
|---|---|---|
| **Quick neural** (14) | [Piper](https://github.com/rhasspy/piper), on your processor | 63 to 77 MB each, downloaded once; the first seven share one file. |
| **Studio neural** (27) | [Kokoro](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX), on your graphics chip | One 326 MB download for all of them. Needs WebGPU (current Chrome or Edge). On built-in graphics they start slower and the animation can stutter; on a laptop with two graphics chips, set the browser to "High performance" in Windows' Graphics settings. |
| **In this browser** | Whatever your browser has | No download. Edge has the most, including natural British ones such as Ryan. |

The neural voices run inside the page: turning an answer into speech happens on your computer and sends nothing anywhere. Licences are on each voice's model card: Kokoro is Apache 2.0; the Piper voices here are public domain, CC BY 4.0 (VCTK and Alba, University of Edinburgh) or CC BY-SA 4.0 (Northerner, OpenSLR 83).

## Things to try

- "Who am I?"
- "What did I work on most recently?"
- "How does my drone project work?"
- "Which project uses an ESP32?"
- "Tell me a joke"
- "Remember that the demo is on Friday" (a new star is born in `notes/captures/`)

## Keys

`/` ask · `M` talk · `G` HUD or galaxy · `V` voices · `R` whole galaxy · `Esc` hush and close

Turn on **Listen for "Jarvis"** in Settings to talk hands-free: say "Jarvis, what did I build with drones?", or say "Jarvis", wait for "Yes, sir?", then ask. Typing or pressing `M` while he's talking interrupts him.

## Files

| File | What it does |
|---|---|
| `build.py` | scans the notes and writes `viewer/graph-data.js` (node id = array index) |
| `brain.py` | BM25 note search, the butler persona, the provider chain (Zen, OpenRouter, Claude, CLI, Ollama, offline); `--test` and `--free` |
| `server.py` | serves **only** `viewer/`, plus `/chat`, `/remember`, `/api/status`, `/api/graph` and `/api/health`. Localhost-only by default; in hosted mode it adds the passphrase, CORS and rate limits |
| `github_sync.py` | optional: commits "remember that…" notes to GitHub so they survive Render restarts |
| `viewer/app.js` | start-up, the conversation, the mic, and switching between the two views |
| `viewer/hud.js` | the HUD: panels, project wheel, timeline, scroll effects, targeting cursor |
| `viewer/core.js` | the reactor core, drawn with plain WebGL2 (no library) |
| `viewer/galaxy.js` | the galaxy: 3d-force-graph and three.js from a CDN, loaded only when first needed |
| `viewer/voice.js`, `viewer/tts-worker.js` | the voice picker, and the neural voices running off the main thread |
| `viewer/config.js` | where the page finds the brain when opened from GitHub Pages, and whose repos "Latest work" lists |
| `config.example.json` | all settings: models, order, notes folder. Optional: copy it to `config.json` to customise (`config.json` is git-ignored; the built-in defaults match the example) |

## Troubleshooting

| Symptom | Fix |
|---|---|
| Mic button does nothing | Use Chrome or Edge. Click the lock icon in the address bar and allow the microphone. |
| No sound | Click the page once (browsers block audio until you interact) and check that **Speak answers** is on in Settings. |
| The galaxy won't open | Its 3D libraries load from esm.sh, so you need internet. Hard-reload with Ctrl+Shift+R. |
| The galaxy freezes when a star lights up | The versions in `index.html`'s import map no longer match. Keep `three` at 0.184 or newer with `three-forcegraph` 1.45. |
| A neural voice is slow to start | The first sentence loads the model. Quick voices answer faster than Studio ones. |
| Choppy on an old laptop | It lowers its own resolution when frames drop. Windows' "Animation effects" setting, switched off, also calms everything down. |
| "rejected the API key" | Re-run `setx` with the right key, then `python brain.py --test`. |
| "all models busy" | Free tiers are rate-limited. Wait a minute, add the other provider's key, or reorder the `models` lists. |
| Answers are generic | `notes_dir` points at the wrong folder. Use the full path, then restart. |
