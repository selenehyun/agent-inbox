---
name: agent-inbox
description: Inbox for ideas and follow-up work kept aside without interrupting the current task. Use when the user's message starts with "+ ", "+! " or "+# "; when they mention the inbox (인박스); when you find work outside the current task; and when you finish a task in a project that has a `.agent-inbox` folder.
---

# Agent Inbox

Each project has one inbox, shared by every agent that works in it. Run it from the project folder with the script beside this file:

```sh
python3 <this skill's folder>/scripts/inbox.py --help
```

**In Claude Code, when the `mcp__idea-inbox__*` tools exist, use those and skip the rest of this skill**: they hold that session's inbox, which is separate.

## Keeping an item

A message whose first line starts with a marker is for the inbox. Each line starting with a marker is one item; a line without one continues the item above.

| Marker | Run |
| --- | --- |
| `+ text` | `add` |
| `+! text` | `add --urgent` |
| `+# text` | `add --memo` |

Keep the user's own words, without the marker. Pass them on stdin through a quoted heredoc, which keeps quotes, `$` and backticks intact:

```sh
python3 <this skill's folder>/scripts/inbox.py add <<'INBOX_EOF'
the user's words
INBOX_EOF
```

Confirm in one line, then carry on with the task you were on. With no task under way, stop there: the item waits until the user asks for the inbox.

For something you noticed yourself:

- **The task needs it next** (a step the user agreed to for later): `add --by <your name>`.
- **The task does not need it** (a bug elsewhere, a flaky test, an idea): `add --suggest --by <your name>`, saying where and what you saw.
- **You need the user's decision or approval** for the current work: ask them now. A question kept in the inbox goes unread.

## Working through the inbox

When the task is finished, or the user asks for the inbox:

1. Run `list`. `waiting` items are yours to consider. `taken` ones are in another agent's hands, unless you took them.
2. Decide on every `waiting` item, urgent ones first. Take what you can start now and finish in this turn. Leave the rest: what depends on unfinished work, is obsolete, or needs the user's decision.
3. Run `leave <id> --reason "…"` for each you leave, and `take <id>…` for the rest. Show the user one short line per item: taken or left, and why.
4. Do each taken item, then run `done <id> --note "what you did"`. An item you cannot finish goes back with `leave`.
5. An item that asks for approval first, or needs a decision: ask with your question tool if you have one, otherwise as the last line of your reply, naming the item. Start only once they answer.

You are through when every `waiting` item was taken or left with a reason, and every item you took is done or left.

Run `approve` or `remove` only on the user's word, such as "approve that one" or "drop it".
