# Research Deck for Orca

Open a paper's questions, evidence requirements and task progress in one Orca tab.
Filter by stage, question, status or kind of work. A shared task counts once in each selection.
The companion web page uses the same renderer on a paired phone. Everything runs locally.
The interface follows the board's language (`en` or `zh`).

Orca 桌面插件和手机网页读取同一份论文路线图。可按阶段、论点、状态及五种任务类型筛选。
下文的示例均为虚构内容。项目文件、服务配置和聊天记录请留在本机。只想试用时，无需配置 Bot。

## Quick start

Use the repository root on macOS or Linux with Python 3.12+ and Orca 1.4.322 or a compatible later version.
Substitute your local Orca executable if its name differs. The bridge uses the Python standard library.

```sh
mkdir -p "$HOME/Papers/Sample"
board="$HOME/Papers/Sample/Paper.roadmap.json"
python3 -m orca.bridge init "$board"
orca plugin check ./orca/roadmap --json
orca plugin inspect ./orca/roadmap --json
orca plugin install ./orca/roadmap --json
```

Review Orca's access prompt. Expect one sandboxed custom editor for `.roadmap.json`, no additional capabilities.
If you agree, repeat the install with `--approve` and the fingerprint Orca just printed for that exact folder.
The plugin is local to this machine. Open the file from a workspace, or use

```sh
orca plugin open local.research-deck --editor "$board" --json
```

The editor listens to the open document. It never runs Python, starts agents, fetches URLs or writes the board.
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
The page queries the local board about every five seconds while visible. The service binds to 127.0.0.1 and
only serves four fixed assets and a key-protected read-only snapshot. The fragment contains the secret and can
appear in browser history. Do not share the URL, expose the port or publish the board. Replace the key and restart
to revoke old bookmarks. Stop the foreground service with Ctrl+C. No public hosting or phone plugin is required.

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
bots can still report. The companion does not schedule model calls or consume Orca orchestration mail.

## Check changes

Run `python3 -m pytest -q tests/test_orca_bridge.py tests/test_orca_outline.py` with the repository's test dependencies.
For an end-to-end check, open a fictional board in the editor and paired browser, send a sample record,
check that both views update, then resend the same record and verify that the revision stays fixed.
To remove the desktop editor, use `orca plugin uninstall local.research-deck` after closing its tabs.
Board files and any user-managed background service are separate.
