#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Start this checkout's local services and Next.js app on Windows.

Processes already running before this launcher are reused and are not claimed
by the launcher. Run stop.py to close this launcher's owned processes.
"""

from __future__ import annotations

import argparse
import ctypes
import json
import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path
from urllib.parse import urlsplit

from launcher_state import (
    STATE_PATH,
    clear_state,
    load_state,
    make_owned_app,
    new_state,
    normalized_path,
    process_snapshot,
    save_state,
    state_has_live_processes,
)


OLLAMA_PORT = 11434
DEFAULT_FREELLMAPI_URL = "http://127.0.0.1:3001/v1"
APP_PORT = 3000


def open_browser_delayed() -> None:
    time.sleep(5)
    webbrowser.open("http://127.0.0.1:3000")


def read_dotenv_value(path: Path, name: str) -> str | None:
    if not path.is_file():
        return None
    prefix = f"{name}="
    for raw in path.read_text(encoding="utf-8-sig", errors="replace").splitlines():
        line = raw.strip()
        if line.startswith("export "):
            line = line[7:].lstrip()
        if not line or line.startswith("#") or not line.startswith(prefix):
            continue
        value = line[len(prefix) :].strip()
        if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
            value = value[1:-1]
        return value
    return None


def process_matches_path(processes: dict[int, dict], path: Path) -> list[dict]:
    wanted = normalized_path(path)
    return [process for process in processes.values() if normalized_path(process.get("executable")) == wanted]


def listener_owners(listeners: list[dict], port: int, processes: dict[int, dict]) -> list[dict]:
    pids = {int(row["pid"]) for row in listeners if int(row.get("port", 0)) == port}
    return [processes[pid] for pid in pids if pid in processes]


def port_open(host: str, port: int) -> bool:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.settimeout(0.5)
        return probe.connect_ex((host, port)) == 0


def wait_for_port(host: str, port: int, timeout: int, label: str) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if port_open(host, port):
            print(f"Ready: {label} is listening at {host}:{port}.", flush=True)
            return True
        time.sleep(1)
    return False


def ollama_api_ready(timeout: int) -> bool:
    deadline = time.monotonic() + timeout
    url = f"http://127.0.0.1:{OLLAMA_PORT}/api/tags"
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=2) as response:
                if response.status == 200:
                    print(f"Ready: Ollama API at 127.0.0.1:{OLLAMA_PORT}.", flush=True)
                    return True
        except (OSError, urllib.error.URLError, TimeoutError):
            pass
        time.sleep(1)
    return False


def wait_for_web_app(timeout: int) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"http://127.0.0.1:{APP_PORT}/", timeout=4) as response:
                if response.status == 200:
                    print(f"Ready: AM-Core at http://127.0.0.1:{APP_PORT}.", flush=True)
                    return True
        except (OSError, urllib.error.URLError, TimeoutError):
            pass
        time.sleep(2)
    return False


def launch_gui_app(label: str, executable: Path, state: dict, elevated: bool = False) -> bool:
    if not executable.is_file():
        raise RuntimeError(f"{label} executable was not found: {executable}")

    processes, _ = process_snapshot()
    existing = process_matches_path(processes, executable)
    if existing:
        print(f"Already running: {label} (PID {existing[0]['pid']}); stop.py will leave it open.", flush=True)
        return False

    before_pids = {int(process["pid"]) for process in existing}
    child_pid: int | None = None
    if elevated:
        try:
            shell_execute = ctypes.windll.shell32.ShellExecuteW
            shell_execute.restype = ctypes.c_void_p
            shell_execute.argtypes = [ctypes.c_void_p, ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_wchar_p, ctypes.c_int]
            result = shell_execute(None, "runas", str(executable), None, str(executable.parent), 1)
        except (AttributeError, OSError) as exc:
            raise RuntimeError(f"Could not request the Windows UAC launch for {label}: {exc}") from exc
        if not result or int(result) <= 32:
            raise RuntimeError(f"Windows did not launch {label} with elevation (ShellExecute status {int(result or 0)}).")
        print(f"Requested the standard Windows UAC launch for {label}; verifying the resulting process.", flush=True)
    else:
        flags = getattr(subprocess, "DETACHED_PROCESS", 0x00000008) | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0x00000200)
        try:
            child = subprocess.Popen(
                [str(executable)],
                cwd=str(executable.parent),
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                close_fds=True,
                creationflags=flags,
            )
            child_pid = child.pid
        except OSError as exc:
            raise RuntimeError(f"Could not start {label}: {exc}") from exc

    if child_pid is not None:
        print(f"Started {label} (PID {child_pid}); verifying ownership.", flush=True)
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        processes, _ = process_snapshot()
        process = processes.get(child_pid) if child_pid is not None else None
        if process and normalized_path(process.get("executable")) == normalized_path(executable):
            state["apps"].append(make_owned_app(label, child_pid, executable, processes))
            save_state(state)
            return True
        if elevated:
            candidates = [
                row for row in processes.values()
                if int(row.get("pid", 0)) not in before_pids
                and normalized_path(row.get("executable")) == normalized_path(executable)
            ]
            if candidates:
                launched = min(candidates, key=lambda row: str(row.get("created") or ""))
                child_pid = int(launched["pid"])
                state["apps"].append(make_owned_app(label, child_pid, executable, processes))
                save_state(state)
                print(f"Started elevated {label} (PID {child_pid}); ownership verified.", flush=True)
                return True
        elif child.poll() is not None:
            raise RuntimeError(f"{label} exited during startup (exit code {child.returncode}).")
        time.sleep(1)
    if elevated:
        raise RuntimeError(
            f"Could not verify {label} after requesting UAC elevation. Windows may have canceled or blocked the consent prompt; "
            "accept the standard Windows prompt when it is visible, then run start.py again."
        )
    raise RuntimeError(f"Could not verify {label} at the expected executable path after launch.")


def launch_lhm_via_task(executable: Path, state: dict, task_name: str = "LHM_Silent") -> bool:
    """Start LibreHardwareMonitor through its preconfigured elevated task."""
    if not executable.is_file():
        raise RuntimeError(f"LibreHardwareMonitor executable was not found: {executable}")

    processes, _ = process_snapshot()
    existing = process_matches_path(processes, executable)
    if existing:
        print(
            f"Already running: LibreHardwareMonitor (PID {existing[0]['pid']}); stop.py will leave it open.",
            flush=True,
        )
        return False

    task_query = subprocess.run(
        ["schtasks.exe", "/Query", "/TN", task_name, "/XML"],
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=15,
    )
    if task_query.returncode != 0:
        details = (task_query.stderr or task_query.stdout).strip()
        raise RuntimeError(f"Could not verify scheduled task {task_name}: {details or task_query.returncode}")
    if normalized_path(str(executable)) not in normalized_path(task_query.stdout):
        raise RuntimeError(f"Scheduled task {task_name} does not declare the expected executable: {executable}")

    before_pids = {int(process["pid"]) for process in processes.values()}
    result = subprocess.run(
        ["schtasks.exe", "/Run", "/TN", task_name],
        check=False,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="replace",
        timeout=15,
    )
    if result.returncode != 0:
        details = (result.stderr or result.stdout).strip()
        raise RuntimeError(f"Failed to start scheduled task {task_name}: {details or result.returncode}")

    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        processes, _ = process_snapshot()
        candidates = [
            process
            for process in processes.values()
            if int(process.get("pid", 0)) not in before_pids
            and (
                normalized_path(process.get("executable")) == normalized_path(executable)
                or (
                    not process.get("executable")
                    and str(process.get("name") or "").casefold() == executable.name.casefold()
                )
            )
            and process.get("created")
        ]
        if candidates:
            launched = min(candidates, key=lambda process: str(process.get("created") or ""))
            pid = int(launched["pid"])
            if not processes[pid].get("executable"):
                # The scheduled task's XML was verified above; Windows hides
                # the elevated process path from this unelevated snapshot.
                processes[pid]["executable"] = str(executable)
            owned_app = make_owned_app("LibreHardwareMonitor", pid, executable, processes)
            owned_app["taskName"] = task_name
            state["apps"].append(owned_app)
            save_state(state)
            print(
                f"Started LibreHardwareMonitor via Task Scheduler (PID {pid}); ownership verified.",
                flush=True,
            )
            return True
        time.sleep(0.5)

    raise RuntimeError(f"LibreHardwareMonitor did not appear after running scheduled task {task_name}.")


def free_llm_api_port(project_root: Path) -> int:
    raw = os.environ.get("FREELLMAPI_BASE_URL", "").strip() or read_dotenv_value(project_root / ".env.local", "FREELLMAPI_BASE_URL")
    if not raw:
        # FreeLLMAPI keeps its own listener port in its per-user config. The
        # old launcher fallback (3001) is only a provider default and can
        # disagree with the actual desktop app port.
        appdata = Path(os.environ.get("APPDATA", Path.home() / "AppData" / "Roaming"))
        config_path = appdata / "FreeLLMAPI" / "config.json"
        try:
            config = json.loads(config_path.read_text(encoding="utf-8-sig"))
            configured_port = config.get("port") if isinstance(config, dict) else None
            if isinstance(configured_port, int) and 1 <= configured_port <= 65535:
                return configured_port
        except (OSError, json.JSONDecodeError):
            pass
        raw = DEFAULT_FREELLMAPI_URL
    try:
        url = urlsplit(raw)
        if url.scheme not in {"http", "https"} or url.hostname not in {"127.0.0.1", "localhost", "::1"}:
            raise ValueError("endpoint is not a loopback URL")
        return url.port or (443 if url.scheme == "https" else 80)
    except ValueError as exc:
        raise RuntimeError("FREELLMAPI_BASE_URL must be a valid loopback URL for this local launcher.") from exc


def prepare_services(project_root: Path, state: dict, processes: dict[int, dict], listeners: list[dict]) -> None:
    local_app_data = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
    ollama_app = local_app_data / "Programs" / "Ollama" / "ollama app.exe"
    ollama_root = ollama_app.parent
    freellmapi = Path(r"D:\tools\freellmapi\FreeLLMAPI.exe")
    lhm = Path(r"D:\tools\librehardwaremonitor\LibreHardwareMonitor.exe")
    free_port = free_llm_api_port(project_root)

    # Refuse to adopt a listener owned by another program as FreeLLMAPI.
    free_owners = listener_owners(listeners, free_port, processes)
    if free_owners and not any(normalized_path(row.get("executable")) == normalized_path(freellmapi) for row in free_owners):
        owner_names = ", ".join(f"{row.get('name')} PID {row.get('pid')}" for row in free_owners)
        raise RuntimeError(f"FreeLLMAPI port {free_port} is occupied by another process ({owner_names}); left untouched.")

    launch_gui_app("Ollama", ollama_app, state)
    if not ollama_api_ready(90):
        raise RuntimeError("Ollama app opened but its local API did not become ready at 127.0.0.1:11434.")

    launch_gui_app("FreeLLMAPI", freellmapi, state)
    if not wait_for_port("127.0.0.1", free_port, 45, "FreeLLMAPI"):
        raise RuntimeError(f"FreeLLMAPI process opened but port {free_port} did not start listening.")

    launch_lhm_via_task(lhm, state)
    if not wait_for_port("127.0.0.1", 8085, 15, "LibreHardwareMonitor Web Server"):
        raise RuntimeError("LibreHardwareMonitor started, but its sensor API on 127.0.0.1:8085 did not respond.")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--production", action="store_true", help="start the production build (default)")
    mode.add_argument("--dev", action="store_true", help="start the Turbopack development server")
    parser.add_argument("--webpack", action="store_true", help="use the Webpack fallback (development mode only)")
    args = parser.parse_args()
    if args.webpack and not args.dev:
        parser.error("--webpack applies only with --dev; production uses the bundler selected by rebuild.py")

    project_root = Path(__file__).resolve().parent
    node = shutil.which("node")
    project_python = project_root / ".venv" / "Scripts" / "python.exe"
    python = project_python.resolve() if project_python.is_file() else Path(sys.executable).resolve()
    next_cli = project_root / "node_modules" / "next" / "dist" / "bin" / "next"

    if os.name != "nt":
        print("start.py's managed desktop profile currently supports Windows only.", file=sys.stderr)
        return 2
    if not node:
        print("Node.js was not found in PATH.", file=sys.stderr)
        return 1
    if not python.is_file():
        print(f"Python interpreter does not exist: {python}", file=sys.stderr)
        return 1
    if not next_cli.is_file():
        print(f"Project-local Next.js CLI was not found: {next_cli}", file=sys.stderr)
        return 1

    ollama_app = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local")) / "Programs" / "Ollama" / "ollama app.exe"
    required_executables = [
        ollama_app,
        Path(r"D:\tools\freellmapi\FreeLLMAPI.exe"),
        Path(r"D:\tools\librehardwaremonitor\LibreHardwareMonitor.exe"),
    ]
    missing = [str(path) for path in required_executables if not path.is_file()]
    if missing:
        for path in missing:
            print(f"Required local application was not found: {path}", file=sys.stderr)
        return 1

    try:
        initial_processes, initial_listeners = process_snapshot()
    except Exception as exc:
        print(f"Could not inspect Windows process ownership: {exc}", file=sys.stderr)
        return 1

    app_listeners = [row for row in initial_listeners if int(row.get("port", 0)) == APP_PORT]
    if app_listeners:
        owners = ", ".join(f"PID {row['pid']}" for row in app_listeners)
        print(f"Port {APP_PORT} is occupied ({owners}); no services were started.", file=sys.stderr)
        return 2

    try:
        previous = load_state()
        if previous:
            if state_has_live_processes(previous, initial_processes):
                print("A previous start.py profile still owns running processes. Run stop.py before starting it again.", file=sys.stderr)
                return 2
            clear_state()
        state = new_state("start.py")
        save_state(state)
        prepare_services(project_root, state, initial_processes, initial_listeners)
    except Exception as exc:
        print(f"Service startup failed: {exc}", file=sys.stderr)
        print("Any processes started by this attempt are recorded; run stop.py to close only those owned processes.", file=sys.stderr)
        return 1

    is_dev = args.dev
    command = [node, str(next_cli), "dev" if is_dev else "start"]
    if is_dev and args.webpack:
        command.append("--webpack")
    command.extend(["--hostname", "127.0.0.1", "--port", str(APP_PORT)])

    child_env = os.environ.copy()
    child_env["NODE_ENV"] = "development" if is_dev else "production"
    child_env["PORT"] = str(APP_PORT)
    child_env["HOSTNAME"] = "127.0.0.1"
    child_env["DATABASE_URL"] = "file:./dev.db"
    child_env["PYTHON"] = str(python)
    child_env["PYTHON_EXECUTABLE"] = str(python)

    print(f"Project: {project_root}")
    print(f"Mode: {'development' if is_dev else 'production'}")
    if is_dev:
        print(f"Bundler: {'Webpack fallback' if args.webpack else 'Turbopack (Next.js 16 default)'}")
    else:
        print("Bundler: production build selected by rebuild.py")
    print("Database: prisma/dev.db")
    print("Data: data/combinatorial-genesis and data/am-stage-snapshots")
    print(f"Python: {python}")
    print(f"Starting Next.js at http://127.0.0.1:{APP_PORT}")
    print("Run stop.py to stop the project server, unload configured local Ollama models, and close apps started by this launcher.", flush=True)

    if child_env.get("AM_CORE_OPEN_BROWSER") == "1":
        threading.Thread(target=open_browser_delayed, daemon=True).start()

    try:
        server = subprocess.Popen(command, cwd=project_root, env=child_env)
        if not wait_for_web_app(150):
            print("Next.js process started, but the application did not return HTTP 200 within 150 seconds.", file=sys.stderr)
        return server.wait()
    except KeyboardInterrupt:
        print("\nNext.js launcher interrupted. Managed desktop apps remain tracked; run stop.py to close them.")
        return 0
    except OSError as exc:
        print(f"Could not run Next.js: {exc}", file=sys.stderr)
        print("Managed apps remain tracked; run stop.py to close them.", file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
