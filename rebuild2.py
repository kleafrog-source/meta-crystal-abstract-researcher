#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Run the canonical Windows build while recording stage and host diagnostics.

This script deliberately does not stop or start services. As with rebuild.py,
the operator must stop the project server before invoking it.
"""

from __future__ import annotations

import datetime as dt
import glob
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any


def now() -> dt.datetime:
    return dt.datetime.now(dt.timezone.utc)


def iso(value: dt.datetime | None = None) -> str:
    return (value or now()).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def port_is_listening(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.settimeout(0.5)
        return probe.connect_ex((host, port)) == 0


def run_command(
    name: str,
    command: list[str],
    cwd: Path,
    output_path: Path,
    events: list[dict[str, Any]],
) -> int:
    started_at = now()
    started = time.monotonic()
    print(f"[{iso(started_at)}] START {name}: {' '.join(command)}", flush=True)
    with output_path.open("w", encoding="utf-8", errors="replace", newline="") as log:
        log.write(f"Started UTC: {iso(started_at)}\nCommand: {' '.join(command)}\n\n")
        log.flush()
        try:
            process = subprocess.Popen(
                command,
                cwd=cwd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                encoding="utf-8",
                errors="replace",
                bufsize=1,
                shell=False,
            )
            assert process.stdout is not None
            for line in process.stdout:
                sys.stdout.write(line)
                sys.stdout.flush()
                log.write(line)
                log.flush()
            code = process.wait()
        except OSError as exc:
            log.write(f"\nCould not start command: {exc}\n")
            print(f"Could not start {name}: {exc}", file=sys.stderr, flush=True)
            code = 2
    ended_at = now()
    elapsed = time.monotonic() - started
    event = {
        "event": "stage",
        "name": name,
        "started_utc": iso(started_at),
        "ended_utc": iso(ended_at),
        "duration_seconds": round(elapsed, 3),
        "exit_code": code,
        "command": command,
        "log": str(output_path.name),
    }
    events.append(event)
    print(f"[{iso(ended_at)}] END {name}: exit={code}, elapsed={elapsed:.1f}s", flush=True)
    return code


def resolve_pnpm() -> str:
    """Find a native Windows pnpm launcher; subprocess cannot execute pnpm.ps1."""
    candidates: list[str] = []
    path_value = os.environ.get("PATH", "")
    for folder in path_value.split(os.pathsep):
        if not folder:
            continue
        for pattern in ("pnpm.cmd", "pnpm.CMD", "pnpm.bat", "pnpm.exe"):
            candidates.extend(glob.glob(os.path.join(folder, pattern)))
    for candidate in candidates:
        if os.path.isfile(candidate):
            return candidate
    found = shutil.which("pnpm.cmd") or shutil.which("pnpm.CMD") or shutil.which("pnpm.exe")
    if found:
        return found
    raise FileNotFoundError("Could not find pnpm.cmd, pnpm.bat, or pnpm.exe on PATH")


def tree_snapshot(path: Path) -> dict[str, Any]:
    result: dict[str, Any] = {"path": str(path), "exists": path.exists()}
    if not path.exists():
        return result
    count = 0
    total_bytes = 0
    newest_mtime = 0.0
    ext_stats: dict[str, dict[str, int]] = {}
    for base, dirs, names in os.walk(path):
        dirs[:] = [name for name in dirs if name not in {"audio_parts", ".vendor"}]
        for name in names:
            item = Path(base) / name
            try:
                stat = item.stat()
            except OSError:
                continue
            count += 1
            total_bytes += stat.st_size
            newest_mtime = max(newest_mtime, stat.st_mtime)
            ext = item.suffix.lower() or "[no extension]"
            bucket = ext_stats.setdefault(ext, {"files": 0, "bytes": 0})
            bucket["files"] += 1
            bucket["bytes"] += stat.st_size
    result.update(
        files=count,
        bytes=total_bytes,
        newest_mtime_utc=(dt.datetime.fromtimestamp(newest_mtime, dt.timezone.utc).isoformat() if newest_mtime else None),
        extensions=ext_stats,
    )
    return result


def windows_sample() -> dict[str, Any]:
    """Best-effort system sample using read-only Windows performance counters."""
    try:
        import psutil  # type: ignore[import-not-found]

        cpu = psutil.cpu_percent(interval=None)
        vm = psutil.virtual_memory()
        disks = []
        for part in psutil.disk_partitions(all=False):
            drive = part.device.rstrip("\\")
            try:
                usage = psutil.disk_usage(part.mountpoint)
                disks.append({
                    "drive": drive,
                    "mountpoint": part.mountpoint,
                    "total_bytes": usage.total,
                    "free_bytes": usage.free,
                })
            except OSError:
                disks.append({"drive": drive, "mountpoint": part.mountpoint, "error": "unavailable"})
        io = psutil.disk_io_counters(perdisk=True) or {}
        return {
            "source": "psutil",
            "cpu_percent_since_previous_sample": cpu,
            "memory": {"total_bytes": vm.total, "available_bytes": vm.available, "percent_used": vm.percent},
            "disks": disks,
            "disk_io_counters": {
                name: {
                    "read_bytes": value.read_bytes,
                    "write_bytes": value.write_bytes,
                    "read_count": value.read_count,
                    "write_count": value.write_count,
                }
                for name, value in io.items()
            },
        }
    except Exception as exc:
        return {"source": "unavailable", "reason": str(exc)}


def write_json(path: Path, value: Any) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def main() -> int:
    root = Path(__file__).resolve().parent
    if not (root / "package.json").is_file():
        print(f"Project package.json not found: {root / 'package.json'}", file=sys.stderr)
        return 2
    if port_is_listening("127.0.0.1", 3000):
        print("Build not started: port 3000 is in use. Stop the project server first.", file=sys.stderr)
        return 2

    stamp = now().strftime("%Y%m%dT%H%M%SZ")
    out_dir = root / "reports" / "rebuild-diagnostics" / stamp
    out_dir.mkdir(parents=True, exist_ok=False)
    events: list[dict[str, Any]] = []
    try:
        pnpm = resolve_pnpm()
    except OSError as exc:
        print(f"Build not started: {exc}", file=sys.stderr, flush=True)
        return 2
    manifest: dict[str, Any] = {
        "schema": "mmss-rebuild-diagnostics-v1",
        "project": str(root),
        "started_utc": iso(),
        "python": sys.version,
        "platform": sys.platform,
        "commands": [
            [pnpm, "exec", "tsc", "--noEmit", "--pretty", "false", "--incremental", "false"],
            [pnpm, "exec", "next", "build", "--webpack"],
        ],
        "notes": [
            "No services are stopped or started by this script.",
            "Public audio files are inventoried by metadata only; audio_parts is never traversed.",
            "CPU, memory and disk samples are best effort and do not change system settings.",
        ],
    }
    print(f"Diagnostics directory: {out_dir}", flush=True)
    print(f"Project: {root}", flush=True)
    print("No heap, environment, dependency, or build configuration overrides are applied.", flush=True)

    psutil_status: dict[str, Any]
    try:
        import psutil  # type: ignore[import-not-found]  # noqa: F401

        psutil_status = {"available": True, "version": psutil.__version__}
    except Exception as exc:
        psutil_status = {"available": False, "reason": str(exc)}
    manifest["psutil"] = psutil_status

    tracked_files = subprocess.run(
        ["git", "status", "--short", "--branch"], cwd=root, capture_output=True, text=True, encoding="utf-8", errors="replace"
    )
    (out_dir / "git-status.txt").write_text(tracked_files.stdout + tracked_files.stderr, encoding="utf-8")
    manifest["git_status_exit_code"] = tracked_files.returncode

    target_dirs = [root / ".next" / "cache" / "webpack", root / ".next" / "server", root / ".next" / "static", root / "public"]
    manifest["artifacts_before"] = [tree_snapshot(path) for path in target_dirs]
    manifest["free_space_before"] = shutil.disk_usage(root).free

    stop_sampling = threading.Event()
    sample_lock = threading.Lock()
    samples: list[dict[str, Any]] = []

    def sampler() -> None:
        try:
            import psutil  # type: ignore[import-not-found]
            psutil.cpu_percent(interval=None)
            psutil.disk_io_counters(perdisk=True)
        except Exception:
            pass
        while not stop_sampling.wait(5):
            sample = {"timestamp_utc": iso(), **windows_sample()}
            with sample_lock:
                samples.append(sample)

    sampling_thread = threading.Thread(target=sampler, name="rebuild-diagnostics-sampler", daemon=True)
    sampling_thread.start()
    build_started = time.monotonic()
    build_started_utc = iso()
    result = run_command(
        "typecheck",
        manifest["commands"][0],
        root,
        out_dir / "01-typecheck.log",
        events,
    )
    if result == 0:
        result = run_command(
            "next_build_webpack",
            manifest["commands"][1],
            root,
            out_dir / "02-next-build.log",
            events,
        )
    build_elapsed = time.monotonic() - build_started
    stop_sampling.set()
    sampling_thread.join(timeout=10)

    manifest["build_started_utc"] = build_started_utc
    manifest["build_ended_utc"] = iso()
    manifest["build_duration_seconds"] = round(build_elapsed, 3)
    manifest["build_exit_code"] = result
    manifest["stages"] = events
    manifest["artifacts_after"] = [tree_snapshot(path) for path in target_dirs]
    manifest["free_space_after"] = shutil.disk_usage(root).free
    manifest["build_id"] = None
    build_id_path = root / ".next" / "BUILD_ID"
    if build_id_path.is_file():
        manifest["build_id"] = build_id_path.read_text(encoding="utf-8", errors="replace").strip()
    for rel in [
        ".next/trace",
        ".next/trace-build",
        ".next/server/next-server.js.nft.json",
        ".next/server/next-minimal-server.js.nft.json",
        ".next/routes-manifest.json",
        ".next/prerender-manifest.json",
        ".next/build-manifest.json",
        ".next/app-build-manifest.json",
    ]:
        artifact = root / rel
        manifest.setdefault("key_artifacts_after", []).append(
            {"path": rel, "exists": artifact.is_file(), "bytes": artifact.stat().st_size if artifact.is_file() else None}
        )
    with sample_lock:
        write_json(out_dir / "system-samples.json", samples)
    write_json(out_dir / "manifest.json", manifest)
    print(f"Build exit code: {result}", flush=True)
    print(f"Build duration (typecheck + Next.js): {build_elapsed:.1f} seconds", flush=True)
    print(f"Build ID: {manifest['build_id']}", flush=True)
    print(f"Diagnostics saved: {out_dir}", flush=True)
    return result


if __name__ == "__main__":
    raise SystemExit(main())
