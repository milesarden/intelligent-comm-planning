"""Generate the offline GIS coverage index and one verified V6 payload per device."""
from __future__ import annotations

import argparse
import csv
from concurrent.futures import ProcessPoolExecutor
from copy import deepcopy
import hashlib
import json
from pathlib import Path
import sys


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def read_rows(root, name, key):
    path = root / "data/synthetic/nodes" / (name + "_v1.csv")
    with path.open(encoding="utf-8-sig", newline="") as stream:
        return {row[key]: row for row in csv.DictReader(stream)}


def write(path, obj):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(obj, ensure_ascii=False, allow_nan=False, separators=(",", ":")), encoding="utf-8")


def _init_worker(dem, land, raw, tables, terrain_hash, options, selection):
    from terrain import DemTerrain

    global _WORK
    _WORK = (DemTerrain(str(dem), str(land)), raw, tables, terrain_hash, options, selection)


def _compute_batch(ids):
    from app import frozen_coverage_engine as engine

    terrain, raw, tables, terrain_hash, options, selection = _WORK
    return engine.compute_frozen_terrain_coverage(
        raw, tables, terrain=lambda: terrain, fingerprint=lambda: terrain_hash,
        params=options, bandwidth_selection=selection, _device_ids=frozenset(ids))


def generate(scene, repo, assets, output, workers=1):
    from app import frozen_coverage_engine as engine
    name = "gis-situation-example-plain.json" if scene == "plain" else "gis-situation-example.json"
    example = read_json(repo / "front_design/radio-planning-20261022/src/config" / name)
    network = example["network"]
    identity = network["identity"]
    dem = assets / "data/raw/dem/dem_current.json"
    land = assets / "data/raw/landcover/landcover_taihang.json"
    if read_json(dem)["source_sha256"] != example["terrain"]["sourceSha256"]:
        raise ValueError("DEM source does not match the offline example")
    fingerprint = hashlib.sha256()
    for header in (dem, land):
        for source in (header, header.parent / read_json(header)["data_file"]):
            fingerprint.update(source.name.encode())
            fingerprint.update(source.read_bytes())
    terrain_hash = fingerprint.hexdigest()
    models = read_rows(assets, "device_models", "model_id")
    antennas = read_rows(assets, "antenna_models", "antenna_id")
    physical = read_rows(assets, "devices", "device_id")
    profile_path = repo / "data/supplements/coverage_rx_bandwidth_v1.json"
    profile = read_json(profile_path)
    for row in profile["models"]:
        model = models[row["model_id"]]
        if model["model_name"] == row["model_name"] and not model["bandwidth_khz"]:
            model.update(bandwidth_khz=str(row["value_khz"]), bandwidth_origin=profile["data_origin"],
                         bandwidth_source_id=profile["supplement_id"],
                         bandwidth_source_sha256=hashlib.sha256(profile_path.read_bytes()).hexdigest(),
                         bandwidth_source_note=profile["notice"], bandwidth_original_khz="")
    fallback_notes = {}
    if scene == "hills":
        archive = read_json(repo / "data/results/current_dem/w4.json")
        antenna_by_subject = {(p["node_id"], p["band"], p["model_id"]): p["antenna_id"] for p in archive["params"]["params"]}
        active = {link["link_id"] for link in archive["links"] if link["is_available"] == "true"}
    else:
        antenna_by_subject = {}
        active = {link["id"] for link in network["links"] if link["planned_state"] in ("EXCELLENT", "GOOD", "WARNING")}
    nodes = [{"node_id": node["id"], "lon": node["coordinate"][0], "lat": node["coordinate"][1],
              "node_subtype": node["node_subtype"]} for node in network["nodes"]]
    devices = {}
    params = []
    for device in network["devices"]:
        did, nid, mid, band = (device[k] for k in ("id", "station_id", "model_id", "device_class"))
        antenna = antenna_by_subject.get((nid, band, mid))
        source = physical.get(did)
        if scene == "plain" and source and source["node_id"] == nid and source["model_id"] == mid:
            antenna = source["antenna_id"]
        if not antenna or antenna not in antennas:
            fallback_notes[did] = "内置方案与随包资源未提供可核对的冻结天线绑定"
        devices[did] = dict(device_id=did, node_id=nid, model_id=mid, antenna_id=antenna or "UNKNOWN",
                            work_freq_khz=device["frequency_khz"])
        params.append({**{key: value for key, value in devices[did].items() if key != "work_freq_khz"},
                       "band": band, "tx_power_dbm": device["tx_power_dbm"], "antenna_height_m": device["antenna_height_m"]})
    links, assignments, rejected = [], [], set()
    def in_range(device, frequency):
        model = models.get(device["model_id"], {})
        try:
            return float(model["freq_min_khz"]) <= frequency <= float(model["freq_max_khz"])
        except (KeyError, ValueError):
            return False
    for link in network["links"]:
        left, right = devices[link["device_a"]], devices[link["device_b"]]
        lid, freq = link["id"], link["frequency_khz"]
        available = lid in active and freq is not None and all(in_range(row, freq) for row in (left, right))
        if lid in active and freq is not None and not available:
            # Record why a device may be missing an otherwise active link frequency.
            for row in (left, right):
                if not in_range(row, freq):
                    rejected.add(row["device_id"])
        links.append(dict(link_id=lid, node_a_id=link["a"], node_b_id=link["b"], device_class=link["device_class"],
                          device_a_id=left["device_id"], device_b_id=right["device_id"], is_available=available))
        if available:
            assignments.append(dict(link_id=lid, freq_khz=freq))
    raw = dict(solution_id=identity["snapshot_id"][4:], terrain_fingerprint=terrain_hash,
               detail=dict(nodes=nodes, devices=list(devices.values()), links=links,
                           frequency={"link_assignments": assignments}, params={"params": params}))
    tables = {"device_model.csv": list(models.values()), "antenna_model.csv": list(antennas.values())}
    anchor = {key: identity[key] for key in ("plan_id", "task_id", "snapshot_id", "input_version", "condition_version", "resource_revision")}
    anchor.update(resource_content_hash=engine._digest(tables), plan_input_sha256=engine._digest(network),
                  raw_snapshot_sha256=engine._digest(raw), frozen_tables_sha256=engine._digest(tables), terrain_fingerprint=terrain_hash)
    choices = [dict(device_id=row["device_id"], rx_bandwidth_khz=row["options_khz"][0])
               for row in engine.bandwidth_options(raw, tables) if row["state"] == "SELECTION_REQUIRED"]
    def selection(rows):
        if not rows:
            return None
        digest = engine._digest(dict(schema_version=1, source_anchor=anchor, choices=rows))
        return dict(selection_id="FBS-" + digest[:32], selection_hash=digest, source_anchor=anchor, choices=rows)
    options = dict(radius_m=30000, cell_m=1000 if scene == "hills" else 5000, az_step_deg=10)
    init = (dem, land, raw, tables, terrain_hash, options, selection(choices))
    ids = sorted(devices)
    batches = [ids[start:start + 4] for start in range(0, len(ids), 4)]
    bound = {**anchor, "engine_version": "V01-6"}
    index = {"anchor": bound, "parameters": engine._parameters(options), "devices": []}
    target = output / scene

    def collect(result):
        result["provenance"]["limitations"].append("内置参考示例。多值型号采用目录列出的首个接收带宽作为示例假设。")
        for device in result["devices"]:
            write_device(result, device)
        print(scene, len(index["devices"]), "/", len(ids), flush=True)

    def write_device(result, device):
        did = device["device_id"]
        if device["status"] != "COMPLETE":
            if did in fallback_notes:
                device["reasons"].append(fallback_notes[did])
            if did in rejected:
                device["reasons"].append("部分原链路频点不在该设备冻结型号的支持范围内")
        item = dict(id=did, status=device["status"], reasons=device["reasons"])
        if device["status"] == "COMPLETE":
            single = deepcopy(device)
            for part in single["computations"]:
                for key in ("cells", "radial_samples", "rings"):
                    part.pop(key, None)
            selected = [row for row in choices if row["device_id"] == did]
            one_bandwidth = selection(selected)
            sid = one_bandwidth["selection_id"] if one_bandwidth else None
            sha = one_bandwidth["selection_hash"] if one_bandwidth else None
            cache_path = target / (did + ".json")
            cache = dict(state="HIT", cache_key="FCC-" + engine._digest((bound, did, index["parameters"], sha)),
                         anchor=bound, parameters=index["parameters"], reason="",
                         bandwidth_selection_id=sid, bandwidth_selection_hash=sha,
                         result={**result, "status": "COMPLETE", "devices": [single],
                                 "summary": engine._summary([single]),
                                 "provenance": {**result["provenance"],
                                                "sampling": {**result["provenance"]["sampling"],
                                                             "computed_device_frequencies": len(single["computations"]),
                                                             "native_cell_count": sum(part.get("evaluated_samples", 0) for part in single["computations"])},
                                                "bandwidth_selection_id": sid,
                                                "bandwidth_selection_hash": sha, "bandwidth_choices": selected}})
            write(cache_path, cache)
            item["sha256"] = hashlib.sha256(cache_path.read_bytes()).hexdigest()
        index["devices"].append(item)
    if workers == 1:
        _init_worker(*init)
        for batch in batches:
            collect(_compute_batch(batch))
    else:
        with ProcessPoolExecutor(max_workers=workers, initializer=_init_worker, initargs=init) as executor:
            for result in executor.map(_compute_batch, batches):
                collect(result)
    write(target / "index.json", index)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[1])
    parser.add_argument("--algorithm-root", type=Path)
    parser.add_argument("--scene", choices=("hills", "plain"), required=True)
    parser.add_argument("--assets", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--workers", type=int, default=1)
    args = parser.parse_args()
    if not 1 <= args.workers <= 16:
        parser.error("--workers must be between 1 and 16")
    scripts = Path(__file__).resolve().parent
    sys.path[:0] = [str(args.algorithm_root or args.repo / "algorithm-service"), str(scripts), str(scripts / "planning")]
    generate(args.scene, args.repo, args.assets, args.output, args.workers)


if __name__ == "__main__":
    main()
