#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Stop this checkout's Next.js server and unload local Ollama models.

The script is Windows-only. It identifies the app by the listener on port 3000
AND this checkout's absolute Next.js CLI path; it never terminates processes by
name alone. Ollama daemons are left running, while loaded model runners are
unloaded through the matching Ollama CLI.
"""

from __future__ import annotations

import argparse
import base64
import json
import os
import re
import sqlite3
import subprocess
import sys
import time
from pathlib import Path
from typing import Any
from urllib.error import URLError
from urllib.request import urlopen
from urllib.parse import quote, urlsplit, urlunsplit


PROJECT_ROOT = Path(__file__).resolve().parent
APP_PORT = 3000
STOCK_OLLAMA_URL = "http://127.0.0.1:11434"
SAINA_OLLAMA_URL = "http://127.0.0.1:11435"
OLLAMA_ENV_KEYS = (
    "OLLAMA_BASE_URL",
    "AM_STAGE_LFM3_OLLAMA_BASE_URL",
    "METIS_OLLAMA_BASE_URL",
    "AM_STAGE_SAINA_BASE_URL",
)
POWERSHELL_SNAPSHOT = r"""
$ErrorActionPreference = 'Stop'
$processes = @(Get-CimInstance Win32_Process | ForEach-Object {
  [pscustomobject]@{
    pid = [int]$_.ProcessId
    ppid = [int]$_.ParentProcessId
    command = [string]$_.CommandLine
  }
})
$listeners = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
  Where-Object { $_.LocalPort -eq 3000 } | ForEach-Object {
    [pscustomobject]@{ pid = [int]$_.OwningProcess; port = [int]$_.LocalPort }
  })
[pscustomobject]@{ processes = $processes; listeners = $listeners } |
  ConvertTo-Json -Depth 4 -Compress
"""


def one_or_many(value: Any) -> list[dict[str, Any]]:
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def windows_process_snapshot() -> tuple[dict[int, dict[str, Any]], list[dict[str, Any]]]:
    encoded = base64.b64encode(POWERSHELL_SNAPSHOT.encode("utf-16le")).decode("ascii")
    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=20,
    )
    payload = json.loads(result.stdout)
    processes = {int(p["pid"]): p for p in one_or_many(payload.get("processes"))}
    listeners = one_or_many(payload.get("listeners"))
    return processes, listeners


def is_project_next(command: str) -> bool:
    normalized = command.replace("/", "\\").casefold()
    project = str(PROJECT_ROOT).replace("/", "\\").rstrip("\\").casefold()
    return (
        project in normalized
        and "next" in normalized
        and "dist\\bin\\next" in normalized
        and re.search(r"\b(start|dev)\b", normalized) is not None
    )


def process_descendants(root_pid: int, processes: dict[int, dict[str, Any]]) -> list[int]:
    children: dict[int, list[int]] = {}
    for pid, proc in processes.items():
        children.setdefault(int(proc.get("ppid", 0)), []).append(pid)
    result: list[int] = []
    pending = list(children.get(root_pid, []))
    while pending:
        pid = pending.pop()
        if pid in result:
            continue
        result.append(pid)
        pending.extend(children.get(pid, []))
    return result


def launcher_ancestor(pid: int, processes: dict[int, dict[str, Any]]) -> int | None:
    current = processes.get(pid)
    visited: set[int] = set()
    while current:
        parent = int(current.get("ppid", 0))
        if not parent or parent in visited:
            return None
        visited.add(parent)
        ancestor = processes.get(parent)
        if not ancestor:
            return None
        command = str(ancestor.get("command") or "").casefold()
        if "start.py" in command and ("--production" in command or "--dev" in command):
            return parent
        current = ancestor
    return None


def stop_app_server(dry_run: bool) -> bool:
    try:
        processes, listeners = windows_process_snapshot()
    except Exception as exc:  # PowerShell/CIM may be unavailable or access restricted.
        print(f"Could not inspect Windows process ownership: {exc}")
        return False

    candidates = [
        int(listener["pid"])
        for listener in listeners
        if int(listener.get("pid", 0)) in processes
        and is_project_next(str(processes[int(listener["pid"])].get("command") or ""))
    ]
    if not candidates:
        if listeners:
            pids = ", ".join(str(int(item["pid"])) for item in listeners)
            print(f"Port {APP_PORT} is occupied by PID(s) {pids}, but none was verified as this checkout; left untouched.")
        else:
            print(f"No listener found on port {APP_PORT}.")
        return True

    all_stopped = True
    for server_pid in sorted(set(candidates)):
        descendants = process_descendants(server_pid, processes)
        launcher_pid = launcher_ancestor(server_pid, processes)
        target_pid = launcher_pid or server_pid
        if dry_run:
            print(
                f"DRY RUN: would stop verified project server PID {server_pid}"
                + (f" via start.py PID {launcher_pid}" if launcher_pid else "")
                + (f" and {len(descendants)} child process(es).")
            )
            continue

        try:
            subprocess.run(
                ["taskkill.exe", "/PID", str(target_pid), "/T", "/F"],
                check=False,
                capture_output=True,
                text=True,
                encoding="utf-8",
                errors="replace",
                timeout=20,
            )
        except Exception as exc:
            print(f"Could not stop verified server PID {server_pid}: {exc}")
            all_stopped = False
            continue

        time.sleep(0.5)
        try:
            remaining, _ = windows_process_snapshot()
        except Exception:
            remaining = processes
        if server_pid not in remaining:
            print(
                f"Stopped this checkout's server PID {server_pid};"
                f" {len(descendants)} child process(es) were in its process tree."
            )
        else:
            print(f"Server PID {server_pid} is still running; check permissions and its console.")
            all_stopped = False
    return all_stopped


def read_env_file(path: Path) -> dict[str, str]:
    values: dict[str, str] = {}
    if not path.is_file():
        return values
    try:
        for raw_line in path.read_text(encoding="utf-8-sig").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("export "):
                line = line[7:].lstrip()
            key, separator, value = line.partition("=")
            if separator and key.strip() in OLLAMA_ENV_KEYS:
                values[key.strip()] = value.strip().strip("\"'")
    except OSError:
        pass
    return values


def configured_ollama_urls(extra_urls: list[str]) -> list[str]:
    values = [STOCK_OLLAMA_URL, SAINA_OLLAMA_URL]
    for key in OLLAMA_ENV_KEYS:
        if os.environ.get(key, "").strip():
            values.append(os.environ[key].strip())
    for env_file in (PROJECT_ROOT / ".env", PROJECT_ROOT / ".env.local"):
        values.extend(read_env_file(env_file).values())
    values.extend(extra_urls)

    # The main launcher always binds this checkout to prisma/dev.db. Read just
    # the persisted Ollama URL, if available, using SQLite's read-only mode.
    db_path = PROJECT_ROOT / "prisma" / "dev.db"
    if db_path.is_file():
        try:
            uri = f"file:{quote(db_path.as_posix(), safe='/:')}?mode=ro"
            with sqlite3.connect(uri, uri=True, timeout=1) as connection:
                row = connection.execute(
                    'SELECT "value" FROM "Setting" WHERE "key" = ?', ("llm_settings_v1",)
                ).fetchone()
            if row and row[0]:
                settings = json.loads(row[0])
                if isinstance(settings, dict) and isinstance(settings.get("ollamaUrl"), str):
                    values.append(settings["ollamaUrl"])
        except (sqlite3.Error, json.JSONDecodeError, OSError):
            pass

    unique: dict[str, str] = {}
    for raw_url in values:
        try:
            parts = urlsplit(raw_url.strip())
            host = (parts.hostname or "").casefold()
            if parts.scheme not in {"http", "https"} or host not in {"localhost", "127.0.0.1", "::1"}:
                continue
            if parts.username or parts.password or parts.query or parts.fragment:
                # Do not echo or pass credential-bearing URLs to the CLI.
                continue
            path = parts.path.rstrip("/")
            if path not in {"", "/", "/v1"}:
                continue
            port = parts.port or (443 if parts.scheme == "https" else 80)
            normalized = urlunsplit((parts.scheme, parts.netloc, "", "", ""))
            key = f"{parts.scheme}://{host}:{port}"
            unique[key] = normalized
        except ValueError:
            continue
    return list(unique.values())


def safe_endpoint(url: str) -> str:
    parts = urlsplit(url)
    host = parts.hostname or "localhost"
    port = parts.port
    return f"{host}:{port}" if port else host


def ollama_cli_for(url: str) -> Path | None:
    port = urlsplit(url).port
    local_appdata = Path(os.environ.get("LOCALAPPDATA", ""))
    stock = local_appdata / "Programs" / "Ollama" / "ollama.exe"
    saina = Path(r"D:\tools\ollama-saina\ollama.exe")
    if port == 11435:
        return saina if saina.is_file() else None
    if stock.is_file():
        return stock
    from_path = subprocess.run(
        ["where.exe", "ollama"], capture_output=True, text=True, encoding="utf-8", errors="replace"
    )
    first = next((line.strip() for line in from_path.stdout.splitlines() if line.strip()), None)
    return Path(first) if first and Path(first).is_file() else None


def loaded_ollama_models(url: str) -> list[str] | None:
    endpoint = url.rstrip("/") + "/api/ps"
    try:
        with urlopen(endpoint, timeout=2) as response:
            payload = json.loads(response.read().decode("utf-8"))
        models = payload.get("models", []) if isinstance(payload, dict) else []
        return [
            str(model.get("name") or model.get("model"))
            for model in models
            if isinstance(model, dict) and (model.get("name") or model.get("model"))
        ]
    except (OSError, URLError, TimeoutError, json.JSONDecodeError, ValueError):
        return None


def stop_ollama_models(urls: list[str], dry_run: bool) -> bool:
    all_stopped = True
    for url in urls:
        models = loaded_ollama_models(url)
        if models is None:
            print(f"No reachable local Ollama API at {safe_endpoint(url)}.")
            continue
        if not models:
            print(f"No loaded models at {safe_endpoint(url)}.")
            continue

        cli = ollama_cli_for(url)
        if not cli:
            print(f"Models are loaded at {safe_endpoint(url)} but matching Ollama CLI was not found; left loaded: {', '.join(models)}")
            all_stopped = False
            continue

        for model in models:
            if dry_run:
                print(f"DRY RUN: would unload model {model} from {safe_endpoint(url)}.")
                continue
            env = os.environ.copy()
            env["OLLAMA_HOST"] = safe_endpoint(url)
            try:
                result = subprocess.run(
                    [str(cli), "stop", model],
                    cwd=PROJECT_ROOT,
                    env=env,
                    check=False,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=60,
                )
            except (OSError, subprocess.TimeoutExpired) as exc:
                print(f"Could not unload {model} from {safe_endpoint(url)}: {exc}")
                all_stopped = False
                continue
            if result.returncode == 0:
                print(f"Unloaded model {model} from {safe_endpoint(url)}.")
            else:
                print(f"Failed to unload {model} from {safe_endpoint(url)} (exit {result.returncode}).")
                all_stopped = False
    return all_stopped


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--ollama-url",
        action="append",
        default=[],
        help="Additional local Ollama URL to inspect; may be repeated.",
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="Show what would stop without changing processes or unloading models."
    )
    args = parser.parse_args()

    if os.name != "nt":
        print("stop.py currently supports Windows only.", file=sys.stderr)
        return 2

    urls = configured_ollama_urls(args.ollama_url)
    print(f"Project: {PROJECT_ROOT}")
    print(f"App listener: 127.0.0.1:{APP_PORT}")
    if args.dry_run:
        print("Dry run: no processes or models will be stopped.")

    app_ok = stop_app_server(args.dry_run)
    models_ok = stop_ollama_models(urls, args.dry_run)
    print("Ollama daemon processes remain running; only loaded model runners are unloaded.")
    return 0 if app_ok and models_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())
