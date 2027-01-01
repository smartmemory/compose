"""Disposable v1 executor with one durable reservation per request and a real worker.
Only a test workspace can run it. No provider, network or shared queue is involved.
"""

import hashlib
import json
import os
import secrets
import signal
import subprocess
import sys
from pathlib import Path

ROOT = Path.cwd().resolve()
MODE = os.environ["TEST_EXECUTOR_MODE"]
ARGS = sys.argv[1:]


def value(key):
    return ARGS[ARGS.index(key) + 1]


def sha(data):
    return hashlib.sha256(data).hexdigest()


def save(file, record):
    with file.open("x") as out:
        json.dump(record, out)
        out.flush()
        os.fsync(out.fileno())


def answer(body, code=0):
    print(json.dumps(body))
    sys.exit(code)


def interrupt():
    os.kill(os.getpid(), signal.SIGKILL)


def worker():
    """The job, rather than the caller, counts its own start and writes its proof."""
    key, mark = ARGS[1:]
    with Path("starts").open("a") as out:
        out.write(key + " " + str(os.getpid()) + "\n")
    proof = {
        "request": key,
        "mark": mark,
        "run": "real-test-run",
        "step": "prepare",
        "dispatchSha256": sha(secrets.token_bytes(32)),
    }
    names = Path("names.json")  # a test may give the run and step other names
    if names.exists():
        proof.update(json.loads(names.read_text()))
    save(Path(key + ".proof"), proof)


def capabilities():
    flags = dict.fromkeys(
        (
            "request_id_unit",
            "request_id_wave",
            "request_lookup",
            "expected_brief_sha256",
            "mark",
        ),
        True,
    )
    if MODE == "unsupported":
        del flags["request_lookup"]
    answer({"version": 1, "capabilities": flags})


def launch(file, key, scope):
    """Check argv independently, including Python's canonical input hash."""
    wave = ARGS[0] == "launch"
    unit = value("--queue-unit")
    if wave:
        assert ARGS[:5] == ["launch", "group", "--step", "prepare", "--"]
        assert "--brief" not in ARGS and "--work-kind" not in ARGS
    brief = ROOT / "units" / unit / "brief.md" if wave else Path(value("--brief"))
    checksum = sha(brief.read_bytes())
    assert checksum == value("--expected-brief-sha256")
    inputs = {
        key: value("--" + key)
        for key in ("engine", "model", "report", "session", "label")
    }
    inputs.update(
        effort=value("--effort") if "--effort" in ARGS else None,
        brief=str(brief),
        work_kind="author" if wave else value("--work-kind"),
    )
    row = {
        "request": scope,
        "inputs_sha256": sha(json.dumps(inputs, sort_keys=True).encode()),
        "brief_sha256": checksum,
        "status": "pending",
        "unit": unit,
        "wave": "group" if wave else None,
        "step": "prepare" if wave else None,
        "job": None,
        "reason": None,
        "started": False,
        "held": True,
    }
    save(file, row)
    if MODE == "reserved":
        interrupt()
    if MODE.startswith("refuse"):
        row.update(status="refused", reason="no work started", held=False)
    else:
        mark = inputs["label"] + ":" + secrets.token_hex(16)
        child = subprocess.Popen([sys.executable, __file__, "worker", key, mark])
        assert child.wait(timeout=10) == 0
        job = {
            "label": inputs["label"],
            "mark": mark,
            "pid": child.pid,
            "job_json": str(file),
        }
        row.update(status="accepted", job=job, started=True, held=False)
    final = file.with_suffix(".final")
    save(final, row)
    final.replace(file)
    if MODE in ("lost", "refuse-lost"):
        interrupt()
    if MODE == "dispatched":
        answer(dict(row, status="dispatched", held=True))
    answer(row, 1 if row["status"] == "refused" else 0)


def main():
    assert ROOT.parent.name.startswith("test_launch_executor_")
    if ARGS[0] == "worker":
        return worker()
    with Path("calls").open("a") as out:
        out.write(ARGS[0] + "\n")
    if ARGS == ["capabilities", "--json"]:
        capabilities()
    key = value("--request-id")
    workspace = value("--request-workspace")
    assert value("--cwd") == str(ROOT) and "--json" in ARGS
    scope = {
        "request_id": key,
        "request_workspace": workspace,
        "canonical_cwd": str(ROOT),
    }
    file = Path(key + ".answer")
    lookup = ARGS[:2] == ["request", "show"]
    if file.exists():
        row = json.loads(file.read_text())
        if lookup:
            answer(row)
        original = dict(row, state=row["status"], request_id=key)
        answer(dict(row, started=False, status="duplicate", original=original))
    if lookup:
        answer({"status": "unknown", "request": {"request_id": key}})
    assert ARGS[0] in ("run", "launch")
    launch(file, key, scope)


if __name__ == "__main__":
    main()
