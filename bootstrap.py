"""Prepare pinned ONLYOFFICE repositories in work/, without touching existing checkouts."""
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parent


def prepare():
    repos = json.loads((ROOT / "upstream.json").read_text(encoding="utf-8"))
    for name, spec in repos.items():
        dest = ROOT / "work" / name
        cmd = ["git", "-C", str(dest)]
        commit = spec["commit"]
        marker = dest / ".git" / "quetta-ready"
        patch = ROOT / "patches" / spec["patch"] if "patch" in spec else None
        if dest.exists():
            if not marker.is_file() or subprocess.check_output(
                [*cmd, "rev-parse", "HEAD"], text=True
            ).strip() != commit:
                raise SystemExit(f"{name}: unexpected checkout or incomplete setup. Move it aside before retrying.")
            if patch:
                subprocess.run([*cmd, "apply", "--reverse", "--check", str(patch)], check=True)
            continue
        print(f"Preparing {name} at {commit}", flush=True)
        subprocess.run(["git", "init", "-q", str(dest)], check=True)
        subprocess.run([*cmd, "remote", "add", "origin", spec["url"]], check=True)
        subprocess.run([*cmd, "fetch", "--depth=1", "origin", commit], check=True)
        subprocess.run([*cmd, "checkout", "--detach", commit], check=True)
        if patch:
            subprocess.run([*cmd, "apply", "--check", str(patch)], check=True)
            subprocess.run([*cmd, "apply", str(patch)], check=True)
        marker.touch()


if __name__ == "__main__":
    prepare()
