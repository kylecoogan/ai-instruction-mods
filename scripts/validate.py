"""Reject invalid marketplace sources and nested Claude manifests."""
import json
from pathlib import Path, PureWindowsPath
import subprocess
import sys


ROOT = Path(__file__).resolve().parents[1]


def plugin_source(index, plugin):
    name = plugin.get("name") if isinstance(plugin, dict) else None
    if not isinstance(name, str) or not name.strip():
        raise ValueError(f"Plugin entry {index} needs a name. Add a non-empty name string.")
    source = plugin.get("source")
    if (not isinstance(source, str) or not source.startswith("./")
            or "\\" in source or ".." in source.split("/")
            or PureWindowsPath(source.removeprefix("./")).anchor or "\0" in source):
        raise ValueError(
            f"{name}: invalid source {source!r}. Use a relative path starting with ./ "
            "and forward slashes only, without .. segments or a drive."
        )
    try:
        directory = (ROOT / source).resolve()
        if not directory.is_dir():
            raise NotADirectoryError
    except (OSError, RuntimeError, ValueError):
        raise ValueError(
            f"{name}: {source} must be an existing directory. Create it or correct the source."
        ) from None
    if not directory.is_relative_to(ROOT):
        raise ValueError(f"{name}: {source} resolves outside the repository. Choose a directory inside it.")
    if not (directory / ".claude-plugin/plugin.json").is_file():
        raise ValueError(f"{name}: missing root manifest. Add {source.rstrip('/')}/.claude-plugin/plugin.json.")
    return name, directory.relative_to(ROOT)


def main():
    marketplace = ROOT / ".claude-plugin/marketplace.json"
    try:
        data = json.loads(marketplace.read_text(encoding="utf-8"))
        if not isinstance(data, dict) or not isinstance(data.get("plugins"), list):
            raise ValueError("Invalid marketplace.json. Provide a plugins array.")
        sources = [plugin_source(i, plugin) for i, plugin in enumerate(data["plugins"], 1)]
    except (json.JSONDecodeError, UnicodeDecodeError, OSError) as error:
        print(f"Cannot read marketplace.json. Provide valid UTF-8 JSON. {error}", file=sys.stderr)
        return 1
    except ValueError as error:
        print(error, file=sys.stderr)
        return 1

    files = subprocess.check_output([
        "git", "-C", ROOT, "ls-files", "-z", "--cached", "--others",
        "--exclude-standard", "--", ":(glob)**/.claude-plugin/plugin.json",
    ])
    manifests = [Path(name) for name in files.decode().split("\0") if name]
    failed = False
    for name, source in sources:
        for manifest in manifests:
            if source in manifest.parent.parent.parents and (ROOT / manifest).is_file():
                print(
                    f"{name}: Nested manifest {manifest.as_posix()} inside plugin source {source.as_posix()}. "
                    "claude.ai skips this plugin during account sync because only "
                    "a root manifest is allowed. Move the nested plugin to a "
                    "separate source outside this plugin or another repository.",
                    file=sys.stderr,
                )
                failed = True
    if not failed:
        print(f"Checked {len(sources)} plugin source(s) for nested manifests.")
    return int(failed)


if __name__ == "__main__":
    sys.exit(main())
