#!/usr/bin/env python3
"""A project's inbox, shared by every agent working in it. Python 3.9+, no dependencies."""
import argparse
import contextlib
import json
import os
import secrets
import sys
import time
from pathlib import Path

LOCK_WAIT_S = 5
LOCK_STALE_S = 30
DONE_LIMIT = 30


def home():
    """In the project, not the home folder: sandboxed agents may write only there."""
    here = Path.cwd()
    for folder in (here, *here.parents):
        if (folder / ".agent-inbox").is_dir() or (folder / ".git").exists():
            return folder / ".agent-inbox"
    return here / ".agent-inbox"


@contextlib.contextmanager
def lock(folder):
    path = folder / "lock"
    deadline = time.time() + LOCK_WAIT_S
    while True:
        try:
            os.close(os.open(path, os.O_CREAT | os.O_EXCL))
            break
        except FileExistsError:
            with contextlib.suppress(FileNotFoundError):
                if time.time() - path.stat().st_mtime > LOCK_STALE_S:
                    path.unlink()
                    continue
            if time.time() > deadline:
                sys.exit(f"error: the inbox is busy; if no agent is using it, delete {path}")
            time.sleep(0.05)
    try:
        yield
    finally:
        path.unlink(missing_ok=True)


@contextlib.contextmanager
def opened():
    """The inbox, saved on the way out unless something failed."""
    folder = home()
    folder.mkdir(exist_ok=True)
    # Ignores itself, so it never shows up in the project's git status.
    (folder / ".gitignore").write_text("*\n")
    path = folder / "inbox.json"
    with lock(folder):
        try:
            box = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {"items": [], "done": []}
        except ValueError:
            sys.exit(f"error: {path} is not valid JSON; fix or move it (nothing was changed)")
        yield box
        fresh = path.with_suffix(".tmp")
        fresh.write_text(json.dumps(box, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(fresh, path)


def find(box, ids):
    missing = [one for one in ids if not any(item["id"] == one for item in box["items"])]
    if missing:
        sys.exit(f"error: not in the inbox: {', '.join(missing)}")
    return [item for item in box["items"] if item["id"] in ids]


def line(item):
    marks = [item["state"], *(["urgent"] if item["urgent"] else []), f"by {item['by']}"]
    reason = f"\n    left because: {item['reason']}" if item.get("reason") else ""
    return f"{item['id']} [{', '.join(marks)}] {item['text']}{reason}"


def add(args):
    text = (args.text if args.text is not None else sys.stdin.read()).strip()
    if not text:
        sys.exit("error: no text")
    state = "memo" if args.memo else "suggestion" if args.suggest else "waiting"
    with opened() as box:
        item = {"id": secrets.token_hex(3), "text": text, "state": state, "urgent": args.urgent,
                "by": args.by, "at": int(time.time())}
        box["items"].append(item)
    print(f"added {line(item)}")


def show(_):
    with opened() as box:
        items = sorted(box["items"], key=lambda item: not item["urgent"])
    print("\n".join(map(line, items)) or "the inbox is empty")


def done_log(_):
    with opened() as box:
        done = box["done"]
    print("\n".join(f"{one['text']}\n    -> {one['note']}" for one in reversed(done)) or "nothing done yet")


def take(args):
    with opened() as box:
        items = find(box, args.ids)
        blocked = [item for item in items if item["state"] != "waiting"]
        if blocked:
            sys.exit("error: only waiting items can be taken\n" + "\n".join(map(line, blocked)))
        for item in items:
            item["state"] = "taken"
            item.pop("reason", None)
    print("\n".join(map(line, items)))


def leave(args):
    with opened() as box:
        items = find(box, args.ids)
        blocked = [item for item in items if item["state"] not in ("waiting", "taken")]
        if blocked:
            sys.exit("error: only waiting or taken items can be left\n" + "\n".join(map(line, blocked)))
        for item in items:
            item.update(state="waiting", reason=args.reason)
    print("\n".join(map(line, items)))


def approve(args):
    with opened() as box:
        items = find(box, args.ids)
        blocked = [item for item in items if item["state"] != "suggestion"]
        if blocked:
            sys.exit("error: only suggestions can be approved\n" + "\n".join(map(line, blocked)))
        for item in items:
            item["state"] = "waiting"
    print("\n".join(map(line, items)))


def finish(args):
    with opened() as box:
        items = find(box, args.ids)
        blocked = [item for item in items if item["state"] != "taken"]
        if blocked:
            sys.exit("error: take an item before finishing it\n" + "\n".join(map(line, blocked)))
        box["items"] = [item for item in box["items"] if item not in items]
        box["done"] = (box["done"] + [{"text": item["text"], "note": args.note, "at": int(time.time())}
                                      for item in items])[-DONE_LIMIT:]
    print(f"done: {', '.join(args.ids)}")


def remove(args):
    with opened() as box:
        items = find(box, args.ids)
        box["items"] = [item for item in box["items"] if item not in items]
    print("removed\n" + "\n".join(map(line, items)))


def main():
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(required=True)

    one = commands.add_parser("add", help="keep an item; the text comes from stdin unless --text is given")
    one.add_argument("--text")
    one.add_argument("--by", default="user", help="user (default) or the agent's name")
    one.add_argument("--urgent", action="store_true")
    kind = one.add_mutually_exclusive_group()
    kind.add_argument("--memo", action="store_true", help="the user's note; agents never take it")
    kind.add_argument("--suggest", action="store_true", help="the agent's own idea or finding; waits for the user's approval")
    one.set_defaults(run=add)

    commands.add_parser("list", help="every item, urgent first").set_defaults(run=show)
    commands.add_parser("log", help=f"the last {DONE_LIMIT} finished items").set_defaults(run=done_log)

    for name, run, text in (
        ("take", take, "start on waiting items, so no other agent does"),
        ("leave", leave, "put items back, saying why"),
        ("done", finish, "finish taken items"),
        ("approve", approve, "let suggestions the user approved be taken"),
        ("remove", remove, "delete items"),
    ):
        one = commands.add_parser(name, help=text)
        one.add_argument("ids", nargs="+")
        if name == "leave":
            one.add_argument("--reason", required=True)
        if name == "done":
            one.add_argument("--note", required=True, help="one line: what was done")
        one.set_defaults(run=run)

    args = parser.parse_args()
    args.run(args)


if __name__ == "__main__":
    main()
