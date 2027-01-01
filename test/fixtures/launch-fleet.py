"""Fleet of this test's local executor, queried by the real Stratum session CLI."""
import json
import sys
from pathlib import Path

root = Path(__file__).resolve().parent.parent
assert root.parent.name.startswith("test_launch_executor_")
assert sys.argv[1:] == ["--fleet", "--json"]
capacity = json.loads((root / "reservation.json").read_text())
jobs = []
for result in root.glob("*.answer"):
    job = json.loads(result.read_text()).get("job")
    if job and not result.with_suffix(".proof").exists():
        jobs.append({"session": capacity["lane"], "label": job["label"], "pid": job["pid"]})
print(json.dumps({"count": len(jobs), "max": capacity["slots"], "jobs": jobs}))
