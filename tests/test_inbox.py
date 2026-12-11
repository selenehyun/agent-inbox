import json
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

SCRIPT = Path(__file__).parents[1] / "skills/agent-inbox/scripts/inbox.py"


class InboxTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        (self.root / ".git").mkdir()
        (self.root / "sub").mkdir()

    def run_inbox(self, *args, text="", cwd=None):
        return subprocess.run([sys.executable, SCRIPT, *args], input=text, cwd=cwd or self.root,
                              capture_output=True, text=True, encoding="utf-8")

    def add(self, text, *args):
        return self.run_inbox("add", *args, text=text).stdout.split()[1]

    def test_text_survives_and_a_subfolder_shares_the_inbox(self):
        text = "버그 `x` \"y\" $HOME\n둘째 줄"
        self.add(text)
        self.assertIn(text, self.run_inbox("list", cwd=self.root / "sub").stdout)
        self.assertEqual((self.root / ".agent-inbox/.gitignore").read_text(), "*\n")

    def test_take_then_done_and_no_second_take(self):
        one = self.add("a")
        self.assertNotEqual(self.run_inbox("done", one, "--note", "n").returncode, 0)
        self.assertEqual(self.run_inbox("take", one).returncode, 0)
        self.assertNotEqual(self.run_inbox("take", one).returncode, 0)
        self.assertEqual(self.run_inbox("done", one, "--note", "고침").returncode, 0)
        self.assertIn("empty", self.run_inbox("list").stdout)
        self.assertIn("고침", self.run_inbox("log").stdout)

    def test_memos_and_unapproved_suggestions_cannot_be_taken(self):
        memo, idea = self.add("m", "--memo"), self.add("s", "--suggest", "--by", "codex")
        self.assertNotEqual(self.run_inbox("take", memo).returncode, 0)
        self.assertNotEqual(self.run_inbox("take", idea).returncode, 0)
        self.assertNotEqual(self.run_inbox("leave", idea, "--reason", "r").returncode, 0)
        self.run_inbox("approve", idea)
        self.assertEqual(self.run_inbox("take", idea).returncode, 0)

    def test_urgent_first_and_left_items_keep_their_reason(self):
        one = self.add("plain")
        self.add("now", "--urgent")
        self.run_inbox("take", one)
        self.run_inbox("leave", one, "--reason", "배포 뒤에")
        out = self.run_inbox("list").stdout
        self.assertLess(out.index("now"), out.index("plain"))
        self.assertIn("배포 뒤에", out)

    def test_a_failed_command_and_a_broken_file_change_nothing(self):
        self.add("a")
        path = self.root / ".agent-inbox/inbox.json"
        before = path.read_text()
        self.assertNotEqual(self.run_inbox("remove", "nope").returncode, 0)
        self.assertEqual(path.read_text(), before)
        path.write_text("{")
        self.assertNotEqual(self.run_inbox("add", text="b").returncode, 0)
        self.assertEqual(path.read_text(), "{")

    def test_agents_adding_at_once_lose_nothing(self):
        with ThreadPoolExecutor(12) as pool:
            list(pool.map(lambda i: self.add(f"item {i}"), range(24)))
        self.assertEqual(len(json.loads((self.root / ".agent-inbox/inbox.json").read_text())["items"]), 24)


if __name__ == "__main__":
    unittest.main()
