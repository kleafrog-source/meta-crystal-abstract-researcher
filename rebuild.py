#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Run the repository's canonical production build safely on Windows."""

from __future__ import annotations

import socket
import subprocess
import sys
import time
from pathlib import Path


def port_is_listening(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.settimeout(0.5)
        return probe.connect_ex((host, port)) == 0


def main() -> int:
    project_root = Path(__file__).resolve().parent
    package_json = project_root / "package.json"
    if not package_json.is_file():
        print(f"Project package.json not found: {package_json}", file=sys.stderr)
        return 2

    if port_is_listening("127.0.0.1", 3000):
        print(
            "Build not started: port 3000 is in use. Stop the project server first "
            "so Next.js does not rebuild .next while it is serving requests.",
            file=sys.stderr,
        )
        return 2

    command = "pnpm run build"
    print(f"Project: {project_root}", flush=True)
    print(f"Command: {command}", flush=True)
    print("This uses package.json's canonical typecheck + next build --webpack script.", flush=True)
    print("No heap, environment, dependency, or build configuration overrides are applied.", flush=True)
    started = time.monotonic()
    try:
        result = subprocess.run(command, cwd=project_root, shell=True, check=False)
    except OSError as exc:
        print(f"Could not run the build command: {exc}", file=sys.stderr)
        return 2

    elapsed = time.monotonic() - started
    print(f"Build exit code: {result.returncode}")
    print(f"Build duration: {elapsed:.1f} seconds")
    if result.returncode == 0:
        build_id_path = project_root / ".next" / "BUILD_ID"
        if build_id_path.is_file():
            print(f"Build ID: {build_id_path.read_text(encoding='utf-8').strip()}")
    return result.returncode


if __name__ == "__main__":
    raise SystemExit(main())
