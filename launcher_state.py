"""Small Windows process-ownership manifest shared by start.py and stop.py."""

from __future__ import annotations

import base64
import json
import os
import subprocess
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


STATE_SCHEMA = "mmss-launcher-process-state-v1"
STATE_PATH = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local")) / "mmss-meta-crystal" / "launcher-state.json"

POWERSHELL_PROCESS_SNAPSHOT = r"""
$ErrorActionPreference = 'Stop'
$processes = @(Get-CimInstance Win32_Process | ForEach-Object {
  [pscustomobject]@{
    pid = [int]$_.ProcessId
    ppid = [int]$_.ParentProcessId
    name = [string]$_.Name
    executable = [string]$_.ExecutablePath
    created = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().ToString('o') } else { '' }
    command = [string]$_.CommandLine
  }
})
$listeners = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue | ForEach-Object {
  [pscustomobject]@{ pid = [int]$_.OwningProcess; port = [int]$_.LocalPort }
})
[pscustomobject]@{ processes = $processes; listeners = $listeners } | ConvertTo-Json -Depth 4 -Compress
"""


def one_or_many(value: Any) -> list[dict[str, Any]]:
    if value is None:
        return []
    return value if isinstance(value, list) else [value]


def process_snapshot() -> tuple[dict[int, dict[str, Any]], list[dict[str, Any]]]:
    encoded = base64.b64encode(POWERSHELL_PROCESS_SNAPSHOT.encode("utf-16le")).decode("ascii")
    result = subprocess.run(
        ["powershell.exe", "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=30,
    )
    payload = json.loads(result.stdout)
    processes = {int(item["pid"]): item for item in one_or_many(payload.get("processes"))}
    listeners = one_or_many(payload.get("listeners"))
    return processes, listeners


def normalized_path(value: str | Path | None) -> str:
    return str(value or "").replace("/", "\\").rstrip("\\").casefold()


def identity_from_process(process: dict[str, Any]) -> dict[str, Any]:
    return {
        "pid": int(process["pid"]),
        "path": str(process.get("executable") or ""),
        "created": str(process.get("created") or ""),
    }


def identity_matches(identity: dict[str, Any], processes: dict[int, dict[str, Any]]) -> bool:
    try:
        current = processes.get(int(identity.get("pid", 0)))
    except (TypeError, ValueError):
        return False
    if not current:
        return False
    recorded_created = str(identity.get("created") or "")
    current_created = str(current.get("created") or "")
    if not recorded_created or not current_created or recorded_created != current_created:
        return False

    recorded_path = normalized_path(identity.get("path"))
    current_path = normalized_path(current.get("executable"))
    if current_path:
        return current_path == recorded_path

    # Windows may hide ExecutablePath for an elevated process from this
    # non-elevated launcher. In that case the exact PID + creation timestamp
    # and executable basename remain the identity check; never match by PID
    # alone.
    expected_name = Path(str(identity.get("path") or "")).name.casefold()
    current_name = str(current.get("name") or "").casefold()
    return bool(expected_name and current_name == expected_name)


def descendants(root_pid: int, processes: dict[int, dict[str, Any]]) -> list[dict[str, Any]]:
    children: dict[int, list[dict[str, Any]]] = {}
    for process in processes.values():
        children.setdefault(int(process.get("ppid", 0)), []).append(process)
    found: list[dict[str, Any]] = []
    pending = list(children.get(root_pid, []))
    visited: set[int] = set()
    while pending:
        process = pending.pop()
        pid = int(process["pid"])
        if pid in visited:
            continue
        visited.add(pid)
        found.append(process)
        pending.extend(children.get(pid, []))
    return found


def is_within(path: str | Path | None, root: str | Path) -> bool:
    candidate = normalized_path(path)
    parent = normalized_path(root)
    return bool(candidate and parent and (candidate == parent or candidate.startswith(parent + "\\")))


def make_owned_app(label: str, root_pid: int, expected_path: str | Path, processes: dict[int, dict[str, Any]]) -> dict[str, Any]:
    root = processes.get(int(root_pid))
    if not root or normalized_path(root.get("executable")) != normalized_path(expected_path):
        raise RuntimeError(f"Could not verify the launched {label} process by PID and executable path.")
    install_root = Path(expected_path).parent
    tree = [
        identity_from_process(process)
        for process in descendants(root_pid, processes)
        if is_within(process.get("executable"), install_root) and process.get("created")
    ]
    if not root.get("created"):
        raise RuntimeError(f"Windows did not provide a creation timestamp for the launched {label} process.")
    return {"label": label, "root": identity_from_process(root), "tree": tree}


def load_state(path: Path = STATE_PATH) -> dict[str, Any] | None:
    if not path.exists():
        return None
    try:
        value = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        raise RuntimeError(f"Launcher state exists but cannot be read safely: {path}") from exc
    if not isinstance(value, dict) or value.get("schema") != STATE_SCHEMA:
        raise RuntimeError(f"Refusing to overwrite an unrecognized launcher state file: {path}")
    return value


def state_has_live_processes(state: dict[str, Any], processes: dict[int, dict[str, Any]]) -> bool:
    for app in state.get("apps", []):
        if not isinstance(app, dict):
            continue
        records = [app.get("root"), *app.get("tree", [])]
        if any(isinstance(record, dict) and identity_matches(record, processes) for record in records):
            return True
    return False


def new_state(profile: str) -> dict[str, Any]:
    return {
        "schema": STATE_SCHEMA,
        "profile": profile,
        "createdUtc": datetime.now(timezone.utc).isoformat(),
        "apps": [],
    }


def save_state(state: dict[str, Any], path: Path = STATE_PATH) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_name(path.name + f".{os.getpid()}.tmp")
    temporary.write_text(json.dumps(state, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    os.replace(temporary, path)


def clear_state(path: Path = STATE_PATH) -> None:
    if path.exists():
        path.unlink()
