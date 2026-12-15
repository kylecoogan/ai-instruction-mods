"""Exercise the validator as a CLI in disposable Git repositories."""
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest


class ValidationTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.repo = Path(temp.name) / "repo"
        subprocess.run(["git", "init", "-q", self.repo], check=True)
        self.script = self.repo / "scripts/validate.py"
        self.script.parent.mkdir()
        shutil.copyfile(Path(__file__).resolve().parents[1] / "scripts/validate.py", self.script)
        self.market = self.repo / ".claude-plugin/marketplace.json"
        self.market.parent.mkdir()
        self.manifest("a")
        self.manifest("b")
        self.entry = {"name": "second", "source": "./b"}

    def manifest(self, directory):
        path = self.repo / directory / ".claude-plugin/plugin.json"
        path.parent.mkdir(parents=True)
        path.write_text("{}", encoding="utf-8")
        return path

    def validate(self, error=None, raw=None):
        entries = [{"name": "first", "source": "./a"}, self.entry]
        self.market.write_text(raw if raw is not None else json.dumps({"plugins": entries}),
                               encoding="utf-8")
        result = subprocess.run([sys.executable, self.script], capture_output=True, text=True)
        self.assertNotIn("Traceback", result.stderr)
        self.assertEqual(result.returncode, int(error is not None), result.stderr)
        if error:
            self.assertRegex(result.stderr, error)
        else:
            self.assertIn("Checked 2", result.stdout)

    def test_missing_directory(self):
        self.entry["source"] = "./absent"
        self.validate("second.*absent.*directory")

    def test_clean(self):
        self.validate()

    def test_trailing_slash(self):
        self.entry["source"] = "./b/"
        self.validate()
        self.manifest("b/deep")
        self.validate("second.*Nested manifest.*deep")

    def test_nested_manifest(self):
        self.manifest("b/deep")
        self.validate("second.*Nested manifest.*deep")

    def test_missing_root_manifest(self):
        (self.repo / "b/.claude-plugin/plugin.json").unlink()
        self.manifest("b/deep")
        self.validate(r"second.*root.*\.claude-plugin/plugin.json")

    def test_invalid_paths(self):
        for source in ("./a/../b", r".\b", r"./b\child", "/b", "C:/b", "./C:/b", "b", 42):
            with self.subTest(source=source):
                self.entry["source"] = source
                self.validate(r"second.*source.*\./")

    def test_outside_directory(self):
        self.manifest("../outside")
        if sys.platform == "win32":
            import _winapi
            _winapi.CreateJunction(str(self.repo.parent / "outside"), str(self.repo / "link"))
        else:
            (self.repo / "link").symlink_to("../outside", target_is_directory=True)
        self.entry["source"] = "./link"
        self.validate("second.*inside")

    def test_bad_json(self):
        self.validate("marketplace.json.*JSON", raw="{")

    def test_missing_name(self):
        del self.entry["name"]
        self.validate("entry 2.*name")

    def test_missing_source(self):
        del self.entry["source"]
        self.validate("second.*source")
