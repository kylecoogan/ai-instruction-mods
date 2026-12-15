"""Reject nested Claude manifests in local marketplace plugins."""
import json
from pathlib import Path, PurePosixPath
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]


def main():
    marketplace = ROOT / ".claude-plugin/marketplace.json"
    plugins = json.loads(marketplace.read_text(encoding="utf-8"))["plugins"]
    files = subprocess.check_output([
        "git", "-C", ROOT, "ls-files", "-z", "--cached", "--others",
        "--exclude-standard", "--", ":(glob)**/.claude-plugin/plugin.json",
    ])
    manifests = [PurePosixPath(name) for name in files.decode().split("\0") if name]
    failed = False
    for plugin in plugins:
        source = PurePosixPath(plugin["source"])
        for manifest in manifests:
            if source in manifest.parent.parent.parents and (ROOT / manifest).is_file():
                print(
                    f"Nested manifest {manifest} inside plugin source {source}. "
                    "claude.ai skips this plugin during account sync because only "
                    "a root manifest is allowed. Move the nested plugin to a "
                    "separate source outside this plugin or another repository.",
                    file=sys.stderr,
                )
                failed = True
    if not failed:
        print(f"Checked {len(plugins)} plugin source(s) for nested manifests.")
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
