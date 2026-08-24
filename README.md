# Rhythm

A PWA for logging your time by talking to it.

Hit one button, say *"spent the last hour debugging checkout, then got pulled into a support thread,"* and it turns that into two categorized entries placed on the clock — one Deep work, one Comms flagged as a side quest. The other tabs show where the day actually went.

## What it does

**Record** — one large button. While you hold a recording it runs live speech-to-text *and* keeps the audio as a safety net, so a transcription failure never loses what you said. There's a "type it instead" path for when talking isn't an option.

**Two capture modes.** *Just now* is the quick one — one utterance, split into however many activities it covers, placed on the clock. The model knows when your last entry ended, so if you don't state a window it fills the untracked gap exactly.

*Whole day* is for catching up: talk for as long as you like about how the day has gone, in any order, with vague timing ("standup at 9:30, then the migration until lunch, incident around 2"). It reconstructs the whole day on the clock and shows you the result for review before saving — with anything it had to infer marked, and a choice to replace what's already logged or keep both. Entries you edited by hand are never overwritten.

**Side quests** are tracked as a first-class thing: unplanned detours, rabbit holes, interruptions you got pulled into. The model flags them from how you talk ("got sidetracked", "meant to X but", "ended up"), you can toggle any entry by hand, and Insights shows which detours keep recurring.

**Today** — headline numbers (tracked, side-quest share, longest unbroken focus run), a timeline strip showing the *shape* of the day, a ranked breakdown of where time went, your untracked stretches with a one-tap fill, and the full editable log. Optionally, a short written read on the day.

**Insights** — day-by-day stacked columns, side-quest load per day, category totals, and recurring detours across 7/14/30 days.

**Settings** — AI mode and key, model, category names and classification hints, day-rollover hour, and JSON export/import.

## Running it

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production build into dist/
npm run preview    # serve the built app
```

Deploy `dist/` to any static host. It must be served over HTTPS (or localhost) — microphone access and service workers both require a secure context.

### GitHub Pages

`.github/workflows/deploy.yml` builds and publishes on every push to the default branch.

**One-time setup:** in the repo, go to **Settings → Pages → Build and deployment → Source** and pick **GitHub Actions**. This can't be automated — creating a Pages site needs repo-admin rights, and the workflow's `GITHUB_TOKEN` is refused with `Resource not accessible by integration`. If the source is left on "Deploy from a branch", GitHub publishes the raw repo root instead of the build, and you get a blank page: the source `index.html` points at `/src/main.tsx`, which only exists during development.

The site lands at:

```
https://claudekovalenko.github.io/time-rhythm-tracker/
```

Pages serves from a subpath rather than the domain root, so the workflow sets `BASE_PATH=/time-rhythm-tracker/`. Local dev and a plain `npm run build` stay at `/`. If you preview a Pages-style build locally, pass the same variable to both commands or the assets 404:

```bash
BASE_PATH=/time-rhythm-tracker/ npm run build
BASE_PATH=/time-rhythm-tracker/ npm run preview
```

## Wiring up the AI

The app works with no key at all: entries are logged with a keyword-based category guess you can correct by hand. Categorization gets much better with a model behind it. Two ways to do that, in **Settings → AI categorization**:

### Bring your own key (fastest)

Choose **Anthropic API** and paste a key. It's stored in this browser's IndexedDB and sent directly to the Anthropic API from the page.

Be clear-eyed about the tradeoff: anyone with access to the device — or any script that gets injected into the page — can read that key. It's fine for a personal app on your own phone. It is not fine for anything shared or public.

### Proxy (key stays server-side)

Choose **Proxy** and point it at the Cloudflare Worker in `worker/`:

```bash
cd worker
npm install
npx wrangler secret put ANTHROPIC_API_KEY
npx wrangler deploy
```

Then set `ALLOWED_ORIGINS` in `worker/wrangler.toml` to your app's origin. **Do this before you use it in earnest** — with no allowlist the Worker answers any origin, so anyone who finds the URL can spend your credits. For a second layer, `npx wrangler secret put SHARED_SECRET` and paste the same value into Settings.

The Worker also exposes `POST /transcribe`, which forwards audio to an OpenAI-compatible transcription endpoint if you set `TRANSCRIBE_URL` and `TRANSCRIBE_API_KEY`. That path only matters on browsers without live speech recognition.

**Model:** defaults to Claude Opus 5. Sonnet 5 and Haiku 4.5 are also selectable in Settings — the task is short and structured, so a smaller model holds up well and costs less per log.

## Offline behavior

Recording works offline. Entries are written locally with a keyword guess and the capture is queued; when connectivity or a working key returns, the app re-runs the AI pass and replaces those entries. A badge on the Settings tab shows how many are still queued.

Anything you've edited by hand is left alone — a retry will never overwrite your correction.

## Where your data lives

Everything is in this browser's IndexedDB. There's no account and no server component beyond the optional proxy. The only thing that ever leaves the device is the text of a log entry, sent for categorization.

That also means clearing site data deletes your history. **Settings → Your data → Export JSON** before you clear anything or move devices. Exports deliberately omit API keys.

## Notes on the design

**Categories are capped at eight.** The chart palette has eight categorical slots that are validated for colorblind separation and contrast in both light and dark mode, and hues are never cycled — a ninth category would have to reuse a hue and become ambiguous. You can rename all eight and rewrite their classification hints (the hints are what the model actually classifies against, so they're worth tuning to your work). Categories past the eighth still track fine, they're just drawn in neutral grey.

**Where the time went is a bar chart, not a donut.** It's a magnitude comparison, so a shared baseline wins. Every row carries a visible label and value, and there's a table view behind a disclosure.

**The timeline strip earns its place** by answering "when", which the bars can't: two hours of deep work reads very differently as one block than as eight fragments. Side quests are hatched as well as coloured, so they don't depend on colour alone.

**Untracked time only counts elapsed hours,** and the gap before your first entry of the day is ignored — that's the part of the day you hadn't started logging, not a hole in it.

## Layout

```
src/
  lib/
    types.ts       domain types
    db.ts          IndexedDB via Dexie, export/import
    categories.ts  taxonomy + keyword fallback classifier
    ai.ts          Anthropic calls: utterance splitting, day summary
    speech.ts      Web Speech API + MediaRecorder capture
    logger.ts      utterance -> entries, offline queue and retry
    stats.ts       day/range aggregation, focus runs, gap detection
    time.ts        logical-day math and formatting
  components/      charts, entry row, edit sheet, toast
  tabs/            Record, Today, Insights, Settings
worker/            optional Cloudflare Worker proxy
scripts/           PWA icon generator (no image deps)
```

## Browser support

Live transcription uses the Web Speech API — solid in Chrome and Edge, supported in Safari 14.5+, absent in Firefox. Where it's missing the app still records audio and tells you so, and typing always works. Everything else (IndexedDB, service worker, MediaRecorder) is broadly supported.
