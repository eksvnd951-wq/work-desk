한국어: [README.ko.md](README.ko.md)

# work-desk

A Claude Code mod that splits work across cheaper and stronger subagent models by role, and shows them working in a pixel-art office next to your chat.

![demo](assets/demo-en.gif)

## What it does

- **Office pane (live).** Each subagent role has its own desk on a pixel-art office map. You can watch them read papers at their desk, walk to the bookshelf for searches, go to the whiteboard for the memo board, report at the manager's desk when they finish, or hold their head when a task fails. When idle they get coffee, stretch, or nap on the sofa. Below the map is a duty roster showing rank, role, model, current action, and elapsed time.
- **Role-based model split.** The main session (the orchestrator) hands work to four registered subagents and passes results between them:

  | Title | Role | Agent | Default model | Typical work |
  |---|---|---|---|---|
  | Director (부장) | orchestrator | main session | your model | decides, delegates, merges results |
  | Lead (팀장) | reviewer | `work-desk:reviewer` | Fable 5.2 | read-only review of code, plans, drafts |
  | Manager (과장) | writer | `work-desk:writer` | Opus | key paragraphs, designs, code without a settled design |
  | Associate (대리) | worker | `work-desk:worker` | Sonnet | carries out a fixed plan: conversions, repeated edits, scripts |
  | Staff (사원) | scout | `work-desk:scout` | Haiku | finds files, pulls facts from documents, web lookups (read-only) |
  | Intern (인턴) | other agents | Explore, general-purpose, fork, ... | as called | up to 4 interns on the map |

  The titles are Korean office ranks, shown in English by default: Director (부장), Lead (팀장), Manager (과장), Associate (대리), Staff (사원), and Intern (인턴). Default flow is scout, then writer, then worker, then reviewer, then the orchestrator fixes and reports. Independent pieces go to several agents at once, and each agent's report ends with a suggested next step (for example, a finished draft goes to the reviewer). Built-in agents are routed the same way: Explore, web-fetch, claude-code-guide, and statusline-setup run on Haiku, general-purpose runs on Sonnet, and Plan uses the writer model. Calls that already set a model are left alone.
- **Shared memo board across sessions.** `/memo text` posts a note that every session sees. `/memo @folder text` sends a request only to the session working in that folder. New notes from other sessions appear as toasts and are passed to Claude on your next prompt (last 7 days, up to 5, once each). Claude and its subagents also post settled decisions, terms, deadlines, and paths on their own (the `share_note` tool) and read the board (`read_board`) before asking you again. Claude is also told to check, in this order, the memo board, other sessions' transcripts (the scout reads them), and project memory before asking you for background.
- **Duplicate-work alerts across sessions.** If another session already converted a document to `.md` (markitdown), Claude is pointed to that file instead of converting again. In a narrow case it blocks the run before it starts: a re-conversion, or a whole-file `Read` (no offset, limit, or pages) of the original document, also when the earlier conversion was made by the same session. Repeating the same call runs it. If another session ran the same web search or fetched the same URL in the last 7 days, the call still runs, and Claude is told which session did it and when. Query strings, tokens, and login info are removed from non-search URLs before they are stored. Records expire after 30 days.
- **Band above the prompt.** One line showing folder, context %, 5-hour limit %, who is at work right now (or last turn's time and tool count), the progress of the latest background job (`⏳ 37% · 0:20 left`), and a savings estimate such as `💰 saved $12.4 in total (this session $0.85) · 3.2M read for you · 41 agent runs`. The estimate is the cost of subagent tokens at the main model's price minus their actual cost, plus how many tokens the subagents read so the main context did not have to. The total adds up across all sessions and survives restarts; it starts counting at the first agent turn after 0.11.0 loads (until then the band shows this session alone). Prices come from a built-in table in `hooks/savings.ts` (list prices per million tokens) and may be out of date.
- **Progress of long background jobs.** When Claude runs a command in the background (Bash or PowerShell), the mod reads the last 8 KB of that command's output file every 3 seconds and picks out the latest progress line: tqdm bars, `epoch 37/100`, `Epoch [37/100]`, `[37/100]`, or `37/100`. The pane shows one bar per job (name, %, n/total, time left), up to 5 jobs. A job is hidden when its output has not changed for 2 minutes after 100% or for 10 minutes otherwise (it shows again when new output arrives), and removed when its finish notification arrives. Claude is told to wrap long loops in tqdm and run them in the background so you can watch them.
- **Session dashboard.** Ring gauges for context, 5-hour, and 7-day limits (orange at 70%, red at 85%), turn and tool counts, savings (all sessions in large type, this session below), per-role delegation chips, and token bars per model.
- **Readable theme** for the desktop app: higher-contrast colors, 15 pt body text, 25 pt line height.
- **Toasts** for tasks that ran over 90 seconds, context at 70% and 85%, and usage limit at 80%.
- **`/desk`** (also `/현황`) opens the pane and prints a session summary.
- **Optional GPT bridge** for cross-vendor review. See [below](#optional-gpt-bridge).

## Before you install

- **UI language.** Korean, English, Japanese, and Simplified Chinese. By default (`language: auto`) the mod follows your system locale: Korean, Japanese, or Chinese when the locale starts with `ko`, `ja`, or `zh`, otherwise English. Set `language` to pick one (see [Options](#options)). In English the ranks read Director, Lead, Manager, Associate, Staff, and Intern.
- **Limitations.** Chinese is Simplified only (zh-TW and zh-Hant locales also get Simplified). In the settings screen, only the `language` option is translated; the other option titles and descriptions are Korean only. The `/현황` alias of `/desk` is registered in every language.
- **Tested on Windows.** macOS and Linux should work with the path changes shown below, but they have not been tested.
- **Desktop app vs. terminal.** The Claude desktop app (Code tab) shows the graphic office pane. The terminal gets a text version of the same pane.
- **Language of agents and notes.** With `language: ko`, role agents report to the orchestrator in Korean bullet style (개조식) and board notes are written in Korean. With `en`, `ja`, or `zh`, agents report in plain concise bullets and board notes are written in the user's language; the Korean-only writing rule is dropped. Text that only Claude reads (agent prompts, tool descriptions, duplicate-work notices) is in English for `en`, `ja`, and `zh`. The writer prompt is tuned for research documents (proposals, reports, papers).
- **Models.** The reviewer defaults to `claude-fable-5-2`. If your account cannot use it, set `reviewerModel` to `opus` (see [Options](#options)).

## Install

### Option A: plugin marketplace (one step, Claude Code 2.1.275+)

```
claude plugin marketplace add eksvnd951-wq/work-desk
claude plugin install work-desk@work-desk
```

Start a new session. If the desktop app does not pick it up, use Option B.

### Option B: plugin directory (always works)

Use this if the desktop app does not load marketplace-installed mods.

1. Clone the repo:

   ```
   git clone https://github.com/eksvnd951-wq/work-desk ~/.claude/mods/work-desk
   ```

   On Windows (cmd): `git clone https://github.com/eksvnd951-wq/work-desk "%USERPROFILE%\.claude\mods\work-desk"`

2. Add the folder to `~/.claude/settings.json`, using an absolute path:

   ```json
   "env": { "CLAUDE_CODE_PLUGIN_DIRS": "C:\\Users\\<you>\\.claude\\mods\\work-desk" }
   ```

   On macOS or Linux: `"/home/<you>/.claude/mods/work-desk"` or `"/Users/<you>/.claude/mods/work-desk"`.

3. Quit the Claude app completely and restart it. New sessions load the mod.

**Update:** run `git pull` in the folder and start a new session.

## Options

All on/off options are on by default. To change them, add this to `~/.claude/settings.json`:

```json
"pluginConfigs": {
  "work-desk": {
    "options": { "theme": false, "reviewerModel": "opus" }
  }
}
```

Only the keys you list are changed. Changes take effect in new sessions.

| Key | Default | What it controls |
|---|---|---|
| `language` | `auto` | UI and agent-prompt language: `auto`, `ko`, `en`, `ja`, `zh`. `auto` follows the system locale (`ko`, `ja`, `zh`, otherwise `en`) |
| `theme` | `true` | Readable colors and font size in the desktop app |
| `band` | `true` | Info line above the prompt |
| `toasts` | `true` | Toasts for long tasks and context or usage limits |
| `split` | `true` | Registers scout, worker, writer, and reviewer agents and tells the main model to delegate |
| `routeBuiltins` | `true` | Explore and web-fetch run on Haiku, general-purpose on Sonnet, and Plan on the writer model (unless the call sets a model) |
| `writerModel` | `opus` | Writer model: `opus`, `claude-fable-5-2`, `sonnet` |
| `reviewerModel` | `claude-fable-5-2` | Reviewer model: `claude-fable-5-2`, `opus`, `sonnet`. A different model from the writer gives a second view |
| `board` | `true` | `/memo`, the memo board in the pane, and alerts for new notes |
| `boardContext` | `true` | Passes other sessions' new notes (last 7 days, up to 5) to Claude on your next prompt |
| `flowPane` | `true` | Opens the pane once, the first time a session delegates to an agent |
| `dedupe` | `true` | Duplicate-work alerts across sessions |
| `progress` | `true` | Progress bars for this session's background commands (reads the tail of their output files) |

## Turn off or uninstall

- **Turn off single features:** set them to `false` under `options` as shown above.
- **Turn off the whole mod (Option B):** remove the `CLAUDE_CODE_PLUGIN_DIRS` line from `env` and start a new session.
- **Remove completely (Option B):** do the step above, then delete `~/.claude/mods/work-desk`.
- **Option A:** `claude plugin uninstall work-desk@work-desk`, then `claude plugin marketplace remove work-desk`.
- **What stays:** data in Claude Code's plugin store, `~/.claude/llm-bridge/threads/` (bridge threads), and `~/.claude/tools/llm-bridge/ask.py` if you copied it. Delete them by hand if you want them gone.

## What it reads, stores and sends

- **No network calls.** The mod itself sends nothing anywhere. Only the optional GPT bridge below talks to OpenAI (or Google with `--to gemini`), and only when Claude runs that script.
- **Runs no shell commands.** It has no command hooks. It works through the Claude Code mod API: hooks on tool calls, prompts, and agent spawns, plus UI panels, toasts, and slash commands.
- **Changes what Claude is told.** It adds instructions to every session: how to split work across the role agents and how to use the memo board. It also registers the four role agents. Before asking you again, Claude is told to check the memo board, then other sessions' transcripts (the scout agent gets `list_sessions`, `search_session_transcripts`, and `list_events`), then project memory. Turn off `board` to remove that text (the board tools go with it); turning off `split` removes the delegation text. With `split` on, more work runs on subagents, including the reviewer on Fable 5.2. Turn options off if you do not want that.
- **Reads, locally:**
  - Token usage of the current session, for the band and the savings estimate.
  - File size and modified time of documents and their `.md` conversions, for duplicate alerts.
  - The text of up to 3 ego-browser scripts a command points at (up to 512 KB each), to pick out the URLs they open.
  - The last 8 KB of the output files of background commands the session itself started (up to 5 at a time), to show their progress. Session state keeps only the job label (the description, or the first 40 characters of the command), the output file path, and the latest progress figures including the tqdm `desc`; no output text is stored. A job whose output stops changing is hidden (2 minutes after 100%, 10 minutes otherwise) and shows again when the file changes; it is removed on its finish notification, when more than 5 jobs pile up, or after 24 hours without change.
  - Limits: the bars rely on an internal field (`backgroundOutputPath`) of the command result, so they may not show on some builds; nested tqdm bars may alternate; output printed without flush may show late; the all-session savings total can miss a share if three sessions write at the same moment.
- **Stores, locally, in Claude Code's own plugin store:**
  - Memo board notes (the latest 40; delete one or all from the pane).
  - Duplicate-work records: file paths, and URLs with non-search query strings removed. These expire after 30 days.
  - Web search queries and session id and folder name, with the duplicate-work records.
  - Per-session counters, including paths of recently edited files (up to 8).
  - One all-sessions savings total (key `lifetimeSavings`: dollars saved, tokens read for you, agent runs, start time).
  - Nothing goes into your project folders.
- **Pixel art.** `hooks/office-art.ts` is generated, not hand-written. `tools/art/build_art.py` turns the sprite sheets in `tools/art/` into compact SVG strings, so you can rebuild it from the images.

## Optional GPT bridge

Lets Claude ask an OpenAI model for a second opinion or hand it bulk fill-in work. It uses the OpenAI Codex CLI with your ChatGPT login, so there is no API key and no per-call API cost. Codex runs in a read-only sandbox.

1. Install the OpenAI Codex app or CLI and sign in with your ChatGPT account.
2. Copy `tools/llm-bridge/ask.py` to `~/.claude/tools/llm-bridge/ask.py`.

With `split` on, sessions are told they can call it and check whether the file exists (with `split` off, the bridge note is gone too). Example:

```
python ~/.claude/tools/llm-bridge/ask.py --to gpt "Review this plan: ..."
python ~/.claude/tools/llm-bridge/ask.py --to gpt --thread review1 --file draft.md "Check this draft"
```

Threads (`--thread`) are stored under `~/.claude/llm-bridge/threads/`, so a later call (or `--to gemini` with the Gemini CLI) can see the earlier conversation. If the file is not there, sessions do not use the bridge.

## Credits and license

- Pixel art: the office map and characters were generated with Gemini and converted to pixel SVG (`hooks/office-art.ts`) by `tools/art/build_art.py`.
- `hooks/make-colors.js` is a generated file included as is; its header says it was generated from the design system's theme code.
- License: MIT (see [LICENSE](LICENSE)).

Version 0.11.0. The full changelog is in [README.ko.md](README.ko.md) (Korean).
