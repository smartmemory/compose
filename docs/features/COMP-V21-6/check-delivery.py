"""Check the V2.1 release map against its records and the offline acceptance registers."""

import csv
import json
import re
from graphlib import TopologicalSorter
from pathlib import Path

FEATURES = Path(__file__).resolve().parents[1]
GUIDE = FEATURES / "COMP-ROOM-ACCEPTANCE"


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def release_graph():
    """Keep only binding prerequisites. A missing project or target cannot silently create a stage."""
    graph = {}
    moved = set()
    for path in sorted(FEATURES.glob("COMP-V21-*/feature.json")):
        item = json.loads(path.read_text(encoding="utf-8"))
        code = item["code"]
        require(code == path.parent.name, f"Record does not match {path}")
        needs = list(item.get("depends_on", []))
        for link in item.get("links", []):
            if link["kind"] != "depends_on" or link.get("strength") == "soft":
                continue
            require(
                not link.get("to_project"), f"Check external prerequisite of {code}"
            )
            needs.append(link["to_code"])
        require(len(set(needs)) == len(needs), f"Duplicate prerequisite for {code}")
        # Retain the original ID and prerequisites when moving decision context.
        if code == "COMP-V21-4":
            require(
                "v2.3" in item["tags"] and not {"v2.1", "v2.2"}.intersection(item["tags"])
                and item["parent"] == "COMP-PRODUCT-KNOWLEDGE"
                and set(needs) == {"COMP-V21-3", "COMP-V21-DECISIONS"},
                "Check the V2.3 decision context assignment",
            )
            moved.add(code)
            continue
        require("v2.1" in item["tags"], f"Missing release target for {code}")
        graph[code] = set(needs)
    require(moved == {"COMP-V21-4"}, "Missing decision context record")
    require(
        graph["COMP-V21-6"] == {"COMP-V21-5", "COMP-V21-REPLAY", "COMP-V21-PORTFOLIO"}
        and graph["COMP-V21-5"] == {"COMP-V21-3", "COMP-V21-DECISIONS"},
        "Reconcile operational acceptance prerequisites",
    )
    require(len(graph) == 12, "Reconcile the V2.1 release scope")
    for code, needs in graph.items():
        require(
            needs <= graph.keys(), f"Unknown target for {code}: {needs - graph.keys()}"
        )
    return graph


def check_diagram(graph):
    """Compare the actual direction of every arrow, including the two additional journeys."""
    text = (GUIDE / "roadmap-2a.md").read_text(encoding="utf-8")
    diagram = text.split("```mermaid", 1)[1].split("```", 1)[0]
    labels = dict(re.findall(r'([A-Z0-9_]+)\["(COMP-V21-[A-Z0-9-]+) · ', diagram))
    simple = re.sub(r'\["[^"]+"\]', "", diagram)
    arrows = re.findall(r"([A-Z0-9_]+) --> ([A-Z0-9_]+)", simple)
    require(
        set(labels.values()) == set(graph),
        "Diagram is missing or renaming release items",
    )
    drawn = [(labels[a], labels[b]) for a, b in arrows]
    actual = [(code, dep) for code, deps in graph.items() for dep in deps]
    require(
        sorted(actual) == sorted(drawn), "Diagram and feature prerequisites disagree"
    )
    stages = {}
    for code in TopologicalSorter(graph).static_order():
        stages[code] = 1 + max((stages[dep] for dep in graph[code]), default=0)
    require(stages["COMP-V21-6"] == max(stages.values()) == 6, "Reconcile stage order")
    require(
        set(graph) - set.union(*graph.values()) == {"COMP-V21-6"},
        "Unverified release branch",
    )
    print(
        f"{len(graph)} feature records, {len(actual)} hard links, {max(stages.values())} stages"
    )


def rows(name, key, expected):
    """Reject missing, extra and duplicate keys before constructing a lookup."""
    with (GUIDE / name).open(encoding="utf-8", newline="") as source:
        data = list(csv.DictReader(source))
    require([row[key] for row in data] == expected, f"Reconcile IDs in {name}")
    return {row[key]: row for row in data}


def check_registers():
    """Match journeys, recovery checks and shared requirements in both directions."""
    flows = rows("v21-parity.csv", "flow", [f"{i:03}" for i in range(1, 129)])
    panels = rows("v21-panels.csv", "id", [f"P{i:02}" for i in range(1, 86)])
    baseline = (GUIDE / "wave-audit.md").read_text(encoding="utf-8")
    guide = (GUIDE / "v21-build.md").read_text(encoding="utf-8")
    names = re.findall(
        r"^\| (\w+) \| [^|]+ \| [^|]+ \| (?:new|changed|existing) \|", baseline, re.M
    )
    extensions = re.findall(r"^\*\*(\w+) · Compose · (?:new|changed) ·", guide, re.M)
    services = set(names)
    require(len(names) == len(services) == 187, "Missing or duplicate service key")
    require(
        sorted(extensions) == ["ARP", "DCS"] and set(extensions) <= services,
        "Reconcile activity and decision extensions with the audit",
    )
    tasks = re.findall(r"^\| (\d{3}) \| (.+?) \| [^|]+ \| [^|]+ \| [^|]+ \| ([^|]+) \|", baseline, re.M)
    require(len(tasks) == len(flows), "Reconcile task counts")
    by_id = {key: (label, keys) for key, label, keys in tasks}
    used = set()
    for code, flow in flows.items():
        require(
            flow["primary"] and flow["retest"] == "6A", f"Missing assignment for {code}"
        )
        require(
            by_id.get(code) == (flow["task"], flow["backend_keys"]),
            f"Reconcile task and service links for {code}",
        )
        checks = sorted(k for k, panel in panels.items() if panel["flow"] == code)
        require(
            sorted(flow["panels"].split()) == checks, f"Check panel links for {code}"
        )
        keys = {k.strip() for k in flow["backend_keys"].split(",")} - {"Local"}
        require(keys <= services, f"Unknown service for {code}: {keys - services}")
        used.update(keys)
    for code, panel in panels.items():
        require(
            panel["flow"] in flows and all(panel.values()), f"Incomplete panel {code}"
        )
    require(used == services, f"No assigned journey for {services - used}")
    print(
        f"{len(flows)} journeys, {len(panels)} panel cases, {len(services)} service requirements"
    )


if __name__ == "__main__":
    check_diagram(release_graph())
    check_registers()
