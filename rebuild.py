#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Run the canonical typecheck and Next.js production build on Windows."""

from __future__ import annotations

import argparse
import shutil
import socket
import subprocess
import sys
import time
from pathlib import Path

try:
    import psutil
except ImportError:  # Keep the build usable when the optional monitor is absent.
    psutil = None


def port_is_listening(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.settimeout(0.5)
        return probe.connect_ex((host, port)) == 0


def process_tree_rss(pid: int) -> int:
    if psutil is None:
        return 0
    try:
        root = psutil.Process(pid)
        processes = [root, *root.children(recursive=True)]
    except (psutil.Error, OSError):
        return 0
    total = 0
    for process in processes:
        try:
            total += process.memory_info().rss
        except (psutil.Error, OSError):
            pass
    return total


def run_phase(pnpm: str, args: list[str], project_root: Path, label: str) -> tuple[int, float, int]:
    command = subprocess.list2cmdline([pnpm, *args])
    print(f"[{label}] Command: {command}", flush=True)
    started = time.monotonic()
    try:
        process = subprocess.Popen(command, cwd=project_root, shell=True)
    except OSError as exc:
        print(f"[{label}] Could not start command: {exc}", file=sys.stderr, flush=True)
        return 2, time.monotonic() - started, 0

    peak_rss = 0
    while process.poll() is None:
        peak_rss = max(peak_rss, process_tree_rss(process.pid))
        time.sleep(0.5)
    peak_rss = max(peak_rss, process_tree_rss(process.pid))
    elapsed = time.monotonic() - started
    print(f"[{label}] Exit code: {process.returncode}; duration: {elapsed:.1f} s", flush=True)
    if psutil is None:
        print(f"[{label}] Peak memory: not measured (optional psutil is unavailable).", flush=True)
    else:
        print(f"[{label}] Peak process-tree RSS (sampled every 0.5 s): {peak_rss / (1024 * 1024):.0f} MiB", flush=True)
    return int(process.returncode or 0), elapsed, peak_rss


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--webpack", action="store_true", help="use the Webpack fallback instead of the Next.js 16 Turbopack default")
    parser.add_argument("--typecheck-only", action="store_true", help="run and measure the incremental TypeScript check without building")
    options = parser.parse_args()
    if options.webpack and options.typecheck_only:
        parser.error("--webpack cannot be combined with --typecheck-only")

    project_root = Path(__file__).resolve().parent
    pnpm = shutil.which("pnpm")
    if not pnpm:
        print("pnpm was not found in PATH.", file=sys.stderr)
        return 2

    if not options.typecheck_only and port_is_listening("127.0.0.1", 3000):
        print(
            "Build not started: port 3000 is in use. Stop the project server first "
            "so Next.js does not rebuild .next while it is serving requests.",
            file=sys.stderr,
        )
        return 2

    bundler = "Webpack fallback" if options.webpack else "Turbopack (Next.js 16 default)"
    print(f"Project: {project_root}", flush=True)
    print(f"Bundler: {'TypeScript only' if options.typecheck_only else bundler}", flush=True)
    print(f"Peak memory monitoring: {'psutil process tree' if psutil is not None else 'unavailable'}", flush=True)

    total_started = time.monotonic()
    typecheck_code, _, _ = run_phase(pnpm, ["run", "typecheck"], project_root, "typecheck")
    if typecheck_code != 0 or options.typecheck_only:
        print(f"Total duration: {time.monotonic() - total_started:.1f} s", flush=True)
        return typecheck_code

    build_args = ["exec", "next", "build"]
    if options.webpack:
        build_args.append("--webpack")
    build_code, _, _ = run_phase(pnpm, build_args, project_root, "next-build")
    elapsed = time.monotonic() - total_started
    print(f"Build exit code: {build_code}", flush=True)
    print(f"Total typecheck + build duration: {elapsed:.1f} s", flush=True)
    if build_code == 0:
        build_id_path = project_root / ".next" / "BUILD_ID"
        if build_id_path.is_file():
            print(f"Build ID: {build_id_path.read_text(encoding='utf-8').strip()}", flush=True)
    return build_code


if __name__ == "__main__":
    raise SystemExit(main())
