# Pi configuration

A collection of extensions and skills for the [Pi coding agent](https://pi.dev/). This is the `pi/` folder of the `agent-config` repository, which also holds `claude/` and `shared/`. It adds terminal UI improvements, a separate read-only Tutor, and tools for keeping track of work across sessions.

**Getting started:** Follow [INSTALL.MD](./docs/INSTALL.MD) to install, reload, and verify the extensions. To remove this configuration, follow [UNINSTALL.md](./docs/UNINSTALL.md).

| Feature | What it does |
| --- | --- |
| Main UI | Adds a startup dashboard, a path/model footer, and `/context` for a breakdown of context usage. At the end of the status line, each prompt shows elapsed time and tokens in parentheses (`↑` input summed over every model call, so the full context counts again on each call; `↓` out, cache share, cost when reported), with a rotating tip about these extensions underneath; after the run it keeps `Done in … · done <time>`. For image prompts the timer starts before resizing. The status shows `preparing N images`, then `waiting for response` until the first assistant content update. Normal task phases resume without resetting the timer. The top rule of the editor shows the current local time. In fullscreen mode, short conversations sit just above the input dock. While you are scrolled up from the bottom, the nearest prompt above the view stays pinned as a header row; click it to jump back to that prompt, and the header then shows the prompt before it. In fullscreen, `Ctrl+Shift+↑` and `Ctrl+Shift+↓` jump between prompts by default. The clickable header uses Pi’s overlay API but still reads the transcript layout through `extensions/ui/compat/transcript-viewport.ts`. Your messages, the pending message during the undo-send window, and the editor input start with a grey `❯`, with no blank padding row above or below the text. Thinking is hidden with no placeholder. Agent replies and tool calls start with a `⏺` (green for a finished tool, red for a failed one, blinking grey while running); collapsed tool blocks have no background or vertical padding, and expanding one restores Pi's normal background and padding. The prompt header appears only while you are scrolled up from the bottom. These are internal patches too. A collapsed `bash` call shows its command on one line, cut with `…` when too long, followed by `(elapsed · output lines)`; expanding it shows the full command. This uses Pi's public tool-renderer API. While the agent runs, `· esc to interrupt` follows the path below the editor. In `/usage`, a white vertical line on each bar marks how much of the limit window has passed: usage left of the line is on pace (blue), usage past it is red. Below the limits, `Prompt cache (main)` shows requests for the current model in this session, the share of input served from cache, cache misses, and whether the cache is still warm (1h TTL through claude-bridge, 5m otherwise). Right-side panels (`/task`, `/context`, `/jobs`, `/memory` and others) take focus when opened; clicking anywhere outside a panel returns focus to Main. |
| Image gallery | With Kitty graphics, images in a tool result show as a row of small thumbnails. `extensions/ui/compat/image-gallery.ts` replaces the native image row to avoid duplicate previews. Click one to enlarge it in place: the large image sits on the left and every image of that result is stacked as a thumbnail on the right. Click another thumbnail to switch, or click the large image to shrink back. Pasting a clipboard image (`Ctrl+V`) or dropping an image file into the editor inserts `[image #n]`. While the cursor touches a marker, a small preview with a blue outline floats at the right, just above the editor. On submit the marker stays in the chat, the image is attached to the message, and the same thumbnail strip appears under your message. |
| Background jobs | The agent runs servers, watchers and long builds with the `job` tool (`start`, `list`, `logs`, `stop`; `logs` also takes a `query`). `/jobs` or `Alt+J` opens a right-side panel and focuses it. Each job folds open or closed (`Enter`, `←→`, click its header, `a` for all); running jobs start open. Press `/` to search job names and logs: matching is local, tolerates typos and word forms, and links related words (for example `error` also finds `exception` and `failed`). `PgUp/PgDn` or the wheel scrolls a job's log, `x` stops it, `c` clears finished jobs. Logs live under the system temp folder (`pi-jobs/<pid>/`), are capped at 5 MB per job, and are deleted with their running jobs when the session ends; folders left by crashed sessions are cleaned up on the next start. Job commands go through the same block-dangerous policy as `bash`. |
| [Slash Anywhere](#slash-anywhere) | Run commands or stage skills without submitting the Main draft. Press `Alt+/` to open the picker. |
| Tutor | `/tutor` opens a separate English-language chat for code explanations and read-only workspace investigation. Press `Shift+Tab` to switch between Tutor and Main while Tutor is visible. Use `@` for Pi file suggestions and `/` for Tutor actions and references to registered Pi commands, prompts and skills. References do not run Main commands. Press `Ctrl+C` to stop a reply. Tutor can put an approved summary into the Main draft without sending it. |
| Teach | `/skill:teach <topic>` in Main builds a learning workspace in the current directory: mission, sources, HTML lessons, references, and learning records. In Tutor, `/teach <topic>` or `/skill:teach <topic>` uses the guidance in chat without writing workspace files. |
| Thinking shortcuts | `Shift+↑` raises and `Shift+↓` lowers the current model's thinking level, wrapping in both directions. |
| Last prompt | `/prompt` shows the last message sent from Main, not an unsent draft or a Tutor prompt. |
| [Task memory](extensions/task-memory/README.md) | `/task` tracks ongoing work and supports handoffs across compaction and sessions. |
| [Brainstorming and glossary](#brainstorming-and-project-glossary) | `/skill:brainstorm <prompt>` aligns on a change before coding; `/decision` shows confirmed decisions and coverage; `/glossary` searches project terms. |
| [Specifications](#writing-specifications) | `/skill:spec <request>` drafts or revises a Markdown spec, with or without a brainstorm. |
| [Long-term memory](extensions/long-memory/README.md) | Optional `/memory` extension for searchable global and project notes, with confirmation before writes. |
| Undo send | Gives you a brief window to press `Esc` and return a submitted message to the editor before the agent starts. |

Skills and templates are maintained in [`shared/skills/`](../shared/skills), also used by Claude Code. The shared workflows do not require Pi extensions. Pi's `brainstorming`, `domain_glossary`, and `task` tools are optional ways to track decisions, look up terms, and manage approved work. The [`shared-hook`](extensions/shared-hook/index.ts) extension runs the same pre-tool policy as Claude Code. It applies to Pi's `bash`, `read`, `edit`, and `write` tool calls (including calls routed through Pi's nested tool API), not user shell commands or independent extension tools. It is a guardrail, not a sandbox.

Task memory, Tutor history, and last prompts are stored locally per Git checkout, or per session directory outside Git. Keep Tutor history and last-prompt files out of version control. Tutor uses the active model provider; optional long-term memory uses PostgreSQL and Google embeddings.

## Slash Anywhere

Type `/` after a space or at the start of a line in Main. Use Tab or Enter to select a result. An inline skill or prompt template moves to the start of the draft (for example, `Explain snapshots /teach` becomes `/skill:teach Explain snapshots`). Review and submit it yourself.

Selecting a command such as `/reload` runs it immediately, separately from the draft. Typing without selecting does not run it. Use the regular command line for a command that needs arguments. Extensions that explicitly replace the editor can still change it. `Alt+/` opens the picker without typing a slash.

Slash Anywhere ships with Main UI and was tested on Pi 1.6.0. If another inline-slash extension is installed, use only one to avoid competing editor behavior.

## Brainstorming and project glossary

Start with `/skill:brainstorm <feature or change prompt>`. Pi asks clarifying questions about scope, requirements, business rules, edge cases, impact and acceptance. When the `brainstorming` tool tracks the session, `/decision` opens a top-right panel with confirmed decisions, coverage (`pending`, `discussed`, or `not relevant`), and the approved brief. The panel shows the latest brainstorm on the current Pi session branch. Approving the brief does not authorize implementation. A normal brainstorm offers to draft a spec. To continue directly to drafting after brief approval, request the full flow.

Brainstorm uses `/skill:domain-modeling` throughout the discussion to clarify terminology, business rules and processes. It records approved knowledge after brief approval. Follow the owning domain’s documentation conventions. A [glossary map](skills/domain-modeling/GLOSSARY-MAP-FORMAT.md) can link distinct contexts. Use one `##` heading per term followed by a short definition; `Aliases:` and `Boundary:` are optional. Use comma-separated aliases and keep each entry as plain prose.

```markdown
# Domain glossary

## Purchase Order
Aliases: PO, order request

A buyer's formal request to purchase goods or services.

Boundary: Records a purchase commitment; it is not an invoice.
```

Run `/glossary PO` to look up a term or alias, or `/glossary` to list names. Main and Tutor can call `domain_glossary` to retrieve only matching entries. Both lookups search root `GLOSSARY.md` only; read other glossaries directly. Lookups are case-insensitive and prefer exact names or aliases, then prefixes. Glossary content is not injected at startup and needs no database or embeddings.

## Writing specifications

Use `/skill:spec <request>` to draft or revise a spec independently. The skill uses [SPEC-TEMPLATE.md](skills/spec/SPEC-TEMPLATE.md) and follows the project’s spec conventions. Plan checks for business outcomes and edge cases before choosing a solution. For authorized implementation, [tdd](skills/tdd/SKILL.md) guides test-first changes with or without a spec. A spec-only request does not change code or task state.

If you request a build, explicitly approve the written spec and proposed task breakdown together. Pi then starts implementation without another confirmation, unless there is conflicting work in progress. With task memory enabled, `/task` can track the approved steps; otherwise the checklist can stay in the conversation.
