"""Prepare pinned ONLYOFFICE repositories in work/, without touching existing checkouts."""
import argparse
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parent


def prepare(platform="mac"):
    patch_dir = ROOT / "windows" / "patches" if platform == "win" else ROOT / "patches"
    repos = json.loads((ROOT / "upstream.json").read_text(encoding="utf-8"))
    for name, spec in repos.items():
        dest = ROOT / "work" / name
        cmd = ["git", "-C", str(dest)]
        commit = spec["commit"]
        marker = dest / ".git" / "quetta-ready"
        patch = patch_dir / (name + ".patch")
        if "patch" not in spec and not (platform == "win" and name == "build_tools"):
            patch = None
        if dest.exists():
            if not marker.is_file() or marker.read_text().strip() != platform or subprocess.check_output(
                [*cmd, "rev-parse", "HEAD"], text=True
            ).strip() != commit:
                raise SystemExit(f"{name}: unexpected checkout or incomplete setup. Move it aside before retrying.")
            if patch:
                subprocess.run([*cmd, "apply", "--reverse", "--check", str(patch)], check=True)
            continue
        print(f"Preparing {name} at {commit}", flush=True)
        subprocess.run(["git", "init", "-q", str(dest)], check=True)
        subprocess.run([*cmd, "config", "core.autocrlf", "false"], check=True)
        subprocess.run([*cmd, "remote", "add", "origin", spec["url"]], check=True)
        subprocess.run([*cmd, "fetch", "--depth=1", "origin", commit], check=True)
        subprocess.run([*cmd, "checkout", "--detach", commit], check=True)
        if patch:
            subprocess.run([*cmd, "apply", "--check", str(patch)], check=True)
            subprocess.run([*cmd, "apply", str(patch)], check=True)
        marker.write_text(platform)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--platform", choices=["mac", "win"], default="mac")
    prepare(parser.parse_args().platform)
