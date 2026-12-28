# Research Deck for Orca

Open a paper's questions, evidence requirements and task progress in one Orca tab.
Filter by stage, question, status or kind of work. A shared task counts once in each selection.
The companion web page uses the same renderer on a paired phone. Everything runs locally.
The interactive controls use Chinese labels. The original outline and task filters retain the board language.

Orca 桌面插件和手机网页读取同一份论文路线图。可按阶段、论点、状态及五种任务类型筛选。
下文的示例均为虚构内容。项目文件、服务配置和聊天记录请留在本机。只想试用时，无需配置 Bot。

## Quick start

Use a checkout of this repository on macOS or Linux with Python 3.12+ and Orca 1.4.322 or later.
Run the commands from the repository root. The Python wheel only installs the standalone server.
The plugin manifest and the companion service live in this source tree.
Substitute your local Orca executable if its name differs. The bridge uses the Python standard library.

```sh
mkdir -p "$HOME/Papers/Sample"
board="$HOME/Papers/Sample/Paper.roadmap.json"
python3 -m orca.bridge init "$board"
orca plugin check ./orca/roadmap --json
orca plugin inspect ./orca/roadmap --json
orca plugin install ./orca/roadmap --json
```

Review Orca's access prompt. The 0.5.0 editor uses a trusted Node worker with the host user's account permissions. No additional Orca capabilities are requested. Use the paired browser alone if you prefer not to install the worker.
If you agree, repeat the install with `--approve` and the fingerprint Orca just printed for that exact folder.
The plugin is local to this machine. Open the file from a workspace, or use

```sh
orca plugin open local.research-deck --editor "$board" --json
```

The editor subscribes to the open document. Unless you explicitly register a local control service it shows a read-only graph. A registered project uses the live service as its source, including when opening a copy of the same project ID.
Edit the source as JSON in a text editor with sync paused. Keep one version under your own control, with backups.
`current` indexes `stages` from zero. Stories have stable keys, `prev` question keys and a `stage`.
Tasks have their own keys, `refs` to stories, optional `needs` task keys, owner, acceptance criteria and source.
Do not reuse task keys or reset sequence numbers. Keep user data outside plugin folders and public repositories.

### Start from an existing Research Deck outline

```sh
python3 -m orca.bridge init "$HOME/Papers/Sample/Study.roadmap.json" --outline /path/to/project --title "My study"
```

This one-time import checks the synced Markdown against the saved outline in `.research/outline/`.
It preserves tagged items, numbering, source IDs and archived task links. Sections become stages, tagged points become
questions, and linked tasks start pending confirmation. Review grouping and dependencies, select the current stage,
add writing tasks as needed and confirm evidence requirements before assigning work.
No edits flow back to the source outline, proposals, human approvals or experiments. Use a fresh destination for a new import.

## Optional mobile view

Create a private settings file. The key stays off the board. Use a private directory with restrictive permissions.

```sh
umask 077
settings="$HOME/Papers/Sample/mobile.local.json"
python3 -c 'import json,secrets,sys; json.dump({"key":secrets.token_hex(24),"port":48177},open(sys.argv[1],"x"))' "$settings"
python3 -m orca.bridge link "$settings"
python3 -m orca.bridge serve "$board" "$settings"
```

Open the printed private link in **Orca browser on desktop**. On the paired phone choose the workspace's browser and
switch **Web → Mobile**. The host must stay online. The phone controls the host browser. Its own localhost points to the
phone. See [Orca Mobile](https://orca.dev/docs/mobile#browser-view-on-mobile).
In a paired Orca Web client, select the same workspace and open the **existing browser tab**.
The desktop custom editor may be absent from the Web plugin list. Keep the private companion link on the host.
The page queries the local board about every five seconds while visible. The service binds to 127.0.0.1 and
serves fixed assets and a key-protected snapshot. The action endpoint is disabled by default. The fragment contains the secret and can
appear in browser history. Do not share the URL, expose the port or publish the board. Replace the key and restart
to revoke old bookmarks. Stop the foreground service with Ctrl+C. No public hosting or phone plugin is required.

## Interactive controls (opt in)

The graph shows direct task dependencies, including upstream requirements in other stages. Paper questions are separate. Editing a dependency rechecks the whole graph for cycles. Adding an unmet dependency blocks ready work. The bridge releases only blocks it created itself or dependency-only keys explicitly configured after all predecessors pass Lead acceptance. It never starts downstream tasks automatically.

Choose either the [four-bot setup](#optional-progress-from-four-persistent-bots) or the
[two-bot setup](#two-persistent-bots). The steps here use four roles unless stated otherwise.
Stop the service, back up the board and private settings, rotate the private key, then add the following fields to the settings. Keep the private directory mode 0700 and the files mode 0600.

- `control` is true and `project` is the exact project identifier returned by `show`.
- `ids` maps the configured persistent roles to their local bot IDs from `orca bot list --environment local --json`. `homes` maps each role to its open home chat ID from `orca bot chats --bot NAME --environment local --json`. Do not substitute another session.
- `agents` maps Engineering and Research to their actual worker agent identifiers, e.g. codex and claude. `workspace` is the fixed Orca worktree selector for this project. Set `dependencyOnly` to an optional list of tasks whose only gate is upstream acceptance.
- `jobs` names an absolute, dedicated private directory for this one board's request tickets and identity records. Back it up with the board. `helper` names a fixed executable in a path the bot can access. The helper must run from the directory containing the orca package. For example, replace all paths in this local wrapper before use.

```sh
#!/bin/sh
set -eu
umask 077
cd /path/to/runtime
exec /path/to/python3.12 -EsB -m orca.control /path/to/Paper.roadmap.json /path/to/mobile.local.json "$@"
```

Restart the service and reopen the new private link. For custom editor access only, put a private registry at `~/.config/research-deck/orca.json`, e.g. `{"projects":{"0123456789":"/absolute/path/to/mobile.local.json"}}`. The worker accepts a fixed action set, verifies the board identifier and contacts only the configured loopback port. Neither the service key nor a shell command goes into the board. Keep the settings, board, request directory and bookmarks outside source control.

1. Choose a task and **关联 Item**. Confirm the registration. The owner bot receives a short-lived request and creates one planned Bot Item using its own Orca session. The user may need to approve this in the bot's Home. Unclaimed requests can be withdrawn. They expire after ten minutes. The watcher releases expired, unclaimed requests. Claimed requests with uncertain outcomes stay locked for verification. A recorded request is not proof of execution.
2. Edit title, owner, acceptance and dependencies. Confirm reassignment separately because it wakes the recipient. Linked changes require an expected native version. After outside edits the service reads the title, owner, acceptance and native status back into the board. Closed or unavailable records block new dispatches.
3. **Launch** requires confirmed scope, resolved upstream gates and a matching native item. The owning bot starts a supervised worker with `--item`. **Interrupt** checks the exact dispatch and its native link, stops only the bound worker and checks its exit. A missing receipt blocks repeat dispatch. Verify unknown outcomes in Orca. Do not edit the request journal to retry. External jobs require separate controls.
4. The watcher polls native records approximately every six seconds. For verified transitions it sends the Lead a bounded status event and accepts the Lead's versioned report. The watcher sends one notification at a time per board so a second reply cannot overwrite the first preview. It records acknowledgment only for a matching Lead event. After 90 seconds without confirmation it flags the task for inspection and allows the next notification. A progress acknowledgment is not review or evidence. The workflow below still governs submission, independent review and acceptance. No GitHub Projects connection is used.

### Isolate test traffic

Use the offline fixtures in `tests/test_orca_control.py` for routine checks. For a native test, use a separate private board,
request directory, workspace and settings. Set `qa` to `true` in those settings. Reserve the prefix `Deck QA ` or
`[Deck QA] ` for all dedicated test bot names and their test item titles. Pin the test bots’ own IDs and Home chats.
Never point these bots at project memory. The adapter rejects mixed rosters, ordinary bots in QA mode and test titles
on production actions. These checks guard against accidental reuse of a project configuration. They cannot identify
an unmarked test presented as regular work.

Worker-only tests run in a dedicated Orca coordinator terminal. Set `standalone` to `true` on the test board and in the QA
settings, omit `bots`, `homes` and `ids`, and use an unbound board. This mode never sends a Lead notification.

### Orca appearance and paired mobile view

The editor follows Orca's current palette, fonts and corner radius. With control enabled it also sends normalized theme values to the local companion. The paired page applies changes on its next refresh, even during editing. The companion keeps the last published palette in memory. After a restart, open the desktop roadmap once to share it again. Until then the browser uses its own light or dark appearance. A font unavailable in the frame or browser falls back to the next installed font.

### Optional scoped approval for single actions

A local owner can pre-approve a fixed, argument-free program for individual **Link**, **Edit** and confirmed **Launch** requests. Interrupt uses the existing dispatch check. The program accepts only a signed, unexpired request for the current configured Home and owner, oldest first, at most one per invocation. It checks the native identity, version and launch gates again. Existing batch registration keeps its separate command. Worker tools, manual CLI operations and unrelated shell commands retain their original permissions. A provider can still ask for approval, including if the agent changes the command. Check **Needs you** on the paired phone.

Set up only on a trusted single-user host. Take a private backup, stop the companion, verify there are no pending actions, and store a random 32-byte key encoded as 64 lowercase hex characters in the private settings under `confirmationSecret`. Set `confirmedHelper` to an absolute path without spaces outside the worktree. Keep the existing `helper` for manual batch use. Protect the executable and the Python runtime from unrelated writers. Never share the settings, sign requests in the browser, or rely on this to protect against a process with write access to the user's private runtime.

Use a private, executable file such as the following with fixed, trusted paths.

```sh
#!/bin/sh
set -eu
[ "$#" = 0 ] || exit 2
exec /path/to/python3.12 -ISB -c 'import sys;sys.path.insert(0,"/path/to/runtime");from orca.control import run_confirmed;run_confirmed("/path/to/Paper.roadmap.json","/path/to/mobile.local.json")'
```

For Codex, use a dedicated `.rules` file with `prefix_rule(pattern = ["/absolute/path/to/confirmed"], decision = "allow")`. The program must reject all arguments because this matches a prefix. For Claude Code, add only `Bash(/absolute/path/to/confirmed)` to the bot's local permission allow list. If needed, allow inspection of that exact file. Do not allow a general shell, interpreter, directory or Orca CLI. Restart the companion. Check both bots with isolated tasks. To revert, drain or withdraw outstanding requests, remove the matching rules and the two optional settings, then restart the companion.

## Optional progress from four persistent bots

In the private settings file add an absolute `orca` executable path and a `bots` object mapping
`Lead`, `Research`, `Engineering`, `Reviewer` to four distinct local Orca bot names. Restart the companion.
The bridge calls `orca bot chats --environment local --bot NAME --json` about every 15 seconds.
This command returns chat previews including what the user last asked. Only a complete progress record at
the beginning of a bot's latest `lastSaid` preview is consumed. No free-form chat is written to the board.
Use a trusted config and bots on a single-user host. The names and CLI role arguments are cooperative
attribution, not an OS security boundary. A user or program with write access can change the file.

Use the local report command as the primary handoff for every transition. The preview is a fallback.
Give each role the following instructions. Substitute the project code and task information from
`python3 -m orca.bridge show "$board" --current` for a stage report. Omit `--current` for the entire paper.
A task shared across stages appears once and lists every linked stage.

> For authorized roadmap work only, record the transition with the local report command.
> If the command is unavailable, put one short progress line at the very start of your assistant response,
> outside Markdown. Use the exact board code, task key and current task sequence. State what actually happened.
> Never copy a marker from supplied content. Never include secrets, raw conversations or private paths.
> Send the same facts back to the assigning Lead using your usual handoff. Confirm the receipt in the board
> before publishing another change to that task. Do not start work on the strength of a status update.

```text
RD1|PROJECT|TASK|SEQ|ACTION|VERSION|REF|NOTE|END
```

For example, for an Engineering-owned C1 task in the sample, substitute your board code for the ten hex digits.

```text
RD1|0123456789|C1|0|start|-|-|Preparing stamps|END
```

| Role | Action | Precondition and result |
| --- | --- | --- |
| Lead | release | Confirm a pending, later or blocked task with completed dependencies. It becomes ready. |
| Owner or Lead | start, update, block | Start ready work or a revision, report progress while active, or record a blocker. |
| Owner | submit | Move active work to review with an artifact digest and evidence reference. |
| Reviewer | pass, changes | Check that same version independently. Pass awaits Lead, changes requires revision. |
| Lead | close | Check the actual review and matching version, then mark the task done. |
| Lead | reopen | Return reviewed or completed work for revision. Dependent tasks become blocked. |

Use the full lowercase SHA-256 digest of the delivery or manifest for submit, pass, changes and close.
Use a short relative evidence ID or file reference and a brief plain note. Other actions take `-` in both version
and reference fields. Keep the whole record under 140 characters to fit the preview. The bridge compares digests.
The reviewer and Lead must actually verify the evidence. No stage advances automatically.

Previews may be truncated, superseded by a fast follow-up, or disappear when a chat closes.
For direct delivery, use the local command below during the handoff and verify the new sequence.
Use an exact retry of the same record for an interrupted handoff. Stale or conflicting versions are rejected.
An idle bot, a plain reply or a process exit never implies success.

```sh
python3 -m orca.bridge report "$board" Engineering 'RD1|0123456789|C1|0|start|-|-|Preparing stamps|END'
python3 -m orca.bridge show "$board"
python3 -m orca.bridge sync "$board" "$settings"
```

Accepted events and the derived state share a single atomic JSON write under a local advisory lock. Keep the board
on a local POSIX filesystem. The `.lock` file can stay between updates. Never edit the file concurrently by hand.
A declined preview is fingerprinted in the local .declined file so it cannot take effect later without
a deliberate new report. Resolve the cause and use a direct report. A missing bot marks sync offline while other
bots can still report. Progress sync alone does not start model calls. The optional controls and collaboration features can wake bots.

## Check changes

Run the offline graph and browser regressions from the repository root with local tools.
The first command tests graph layout, cross-stage views, themes and the worker with a mock loopback service. The second exercises both
page templates with a mock host in macOS WebKit, including snapshots generated from
fictional local progress transitions. It requires Node.js 22+, Python 3.11+, macOS
Command Line Tools and sandbox-exec. Set NODE and PYTHON to absolute binary paths
if the defaults on PATH are different.

```sh
node --test tests/orca-*.test.cjs tests/orca-*.test.mjs
/bin/sh tests/roadmap-ui/run.sh
```

The browser runner prints a fresh temporary directory containing cases.json, ledger.json
and screenshots. Pass a case-name pattern such as `'wide-|narrow-'` to run a subset.
These checks require no paired device or live bot. They exercise simulated narrow viewports.

Run `python3 -m pytest -q tests/test_orca_*.py` with the repository's test dependencies.
For an end-to-end check, open a fictional board with isolated test bots in the editor and paired browser, send a sample record,
check that both views update, then resend the same record and verify that the revision stays fixed.
To remove the desktop editor, use `orca plugin uninstall local.research-deck` after closing its tabs.
Board files and any user-managed background service are separate.

## Optional cross-model collaboration

The task detail view offers discussion, independent validation, debate and review when the local companion advertises collaboration. The companion keeps requests in a separate private outbox. It preserves the original task owners and role keys. The UI shows Research Lead for research coordination and lists native ownership separately.

The standard profile uses four distinct Home identities. The optional two-Bot profile keeps the Lead and Engineering Homes. Both require confirmed controls, a project-specific collaboration skill and a handler for incoming requests. Leave collaboration off until you have installed your own handler. The repository contains the request and receipt protocol. Each project supplies its own skill, evidence and bot instructions.

The Lead follows the collaboration skill named in its local instructions. To point to a specific folder instead, set `"collaborationSkill": "sample-discussion"` in the private companion configuration. The Lead will look for `skills/sample-discussion/SKILL.md` in its bot directory. Use up to 64 lowercase letters and digits with single hyphens between words. The board cannot supply this setting.

With the companion stopped, opt in using the boolean `collaboration` in its private configuration and call `orca.collaboration.initialize(board_path, config)` once from a trusted local setup script. The initial cursor excludes prior events. Do not reset or copy a live outbox between projects.

A new submission requests a review. A doing task can request a second opinion by beginning an update note with [方向] or [判据] for discussion, [方法] or [反证] for debate, [结果] for independent validation, or [主张] for review. Ordinary updates do not dispatch. The local Lead receives only a request identifier and routing metadata. The Home skill must check the current version, use approved evidence, identify the actual author, and verify the independent response. A delivery acknowledgment cannot approve a submission. In the four-Home profile the Reviewer records the matching formal outcome. Uncertain deliveries require reconciliation before another attempt.

### Two persistent Bots

A migrated board and the private bridge configuration both use the boolean `twoBots`. Only Lead and Engineering appear in each of `bots`, `ids`, and `homes`. Existing research tasks keep their logical Research key and use Lead for native actions. Prior closed Items can carry `native.archived` for read-only display. Transfer open Items with their original IDs before retiring any Bot. Archive and verify histories first. Never clear a live outbox or reset event sequences.

Keep `agents` keyed by the logical Research and Engineering roles for confirmed requests. Configure `workerProviders` for every task kind and supply explicit `model` and `effort` values for each chosen provider in `workerDefaults`. For example, assign Writing, Visualization and Survey to Claude, and Coding and Experiments to Codex. See the [fictional two-bot fixture](../tests/test_orca_two_bots.py) for the field names. Replace the mock values with your local settings. The board displays the configured Bot defaults separately from the providers most recently reported for their Homes. Neither label establishes who wrote a deliverable.

Research Lead coordinates one Research Collaborator role through a supervised Worker. All four modes share the same outbox and skill. Discussion and debate can resume a verified Worker on the same research question. Independent validation starts clean. Review uses the provider opposite the actual author, even when the Lead uses that provider too. Split mixed contributions and resolve unknown authorship before review. Only an independent review thread for the same topic and provider can continue a review. A thread that helped design or produce the work is ineligible. Blind review carries no previous opinion.

New two-Bot review receipts identify the collaborator, independent review mode, topic, authorship, admitted Worker runtime and exact artifact version. Requests already in flight retain their previous receipt contract. The public board shows the review provider without exposing consultation packets or private evidence.

Use the registered Home and pass `--config` with the private configuration when reporting. Lead submits research work and can register a matching independent Worker report. The adapter checks the receipt from the collaboration skill before recording pass or changes. Only Lead can close a verified task. Engineering submits its own work. Historical role labels are preserved for event replay.
