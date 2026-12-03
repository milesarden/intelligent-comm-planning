"""Derive interference overlays from verified local-grid receiver budgets."""

import math
import time
from copy import deepcopy

from .frozen_coverage_engine import FrozenCoverageError, _modules

VERSION = "INTERFERENCE-GRID-1"
# 冻结覆盖默认计入方案冻结干扰源后的结果版本；与按需叠加（VERSION）分别缓存。
DEFAULT_VERSION = "INTERFERENCE-DEFAULT-1"
MAX_PROPAGATION_PAIRS = 60_000
# 默认结果在后台作业中逐设备计算：单台设备的格点×相关干扰源上限及整次作业的时间预算。
DEFAULT_DEVICE_PAIRS = 250_000
DEFAULT_TIME_BUDGET_S = 1200


class _DeviceLimit(Exception):
    """单台设备超出默认计算预算；保留基准覆盖并标明原因，不影响其他设备。"""


def _sum_dbm(values):
    peak = max(values)
    return peak + 10 * math.log10(sum(10 ** ((value - peak) / 10) for value in values))


def receiver_budget(cell, radio, frequency, service, minimum, interference_dbm, dominant_id):
    from propagation import REQUIRED_SNR_DB, noise_floor_dbm

    noise = noise_floor_dbm(frequency, radio["bw"])
    combined = noise if interference_dbm is None else _sum_dbm([noise, interference_dbm])
    required = max(radio["sens"], combined + REQUIRED_SNR_DB[service])
    # Preserve the exact baseline values for empty or spectrally isolated sources.
    margin = cell["margin_db"] if interference_dbm is None else cell["rx_power_dbm"] - required
    covered = cell["is_coverage"] and margin >= minimum
    return dict(interference_dbm=interference_dbm, sinr_db=cell["rx_power_dbm"] - combined,
                required_after_db=required, margin_after_db=margin, is_coverage_after=covered,
                suppressed_by_interference=cell["is_coverage"] and not covered,
                dominant_interference_id=dominant_id)


def _active_jammers(sources):
    from interference import Jammer

    jammers = [Jammer(row) for row in sources]
    return [j for j in jammers if j.active and j.duty > 0]


def _relevant(jammers, frequency, bandwidth):
    from interference import FDR_CAP_DB, fdr_db

    return [j for j in jammers if fdr_db(j.f, j.bw, frequency, bandwidth) < FDR_CAP_DB - 1e-9]


def _cell_budgets(part, radio, service, relevant, cache, options, check):
    """逐格计算计入相关干扰源后的接收预算；返回格结果及各干扰源造成的压制格数。"""
    from interference import interference_at

    frequency = part["freq_khz"]
    spacing = part["cell_m"]
    lon0, lat0 = part["origin"]
    dx = spacing / (111320 * math.cos(math.radians(lat0)))
    dy = spacing / 111320
    losses, cells = {}, []
    for cell in part["cells"]:
        check()
        lon, lat = lon0 + dx * cell["gx"], lat0 + dy * cell["gy"]
        powers = interference_at(cache, relevant, lon, lat, options["rx_height_m"], 0.0, frequency, radio["bw"])
        if any(not math.isfinite(power) for power in powers.values()):
            raise FrozenCoverageError("INTERFERENCE_GRID_POWER", "干扰传播结果包含非有限功率")
        dominant = max(powers, key=powers.__getitem__) if powers else None
        budget = receiver_budget(cell, radio, frequency, service, options["margin_min_db"],
                                 _sum_dbm(list(powers.values())) if powers else None, dominant)
        cells.append({**cell, **budget, "contributions_dbm": powers})
        if budget["suppressed_by_interference"] and dominant:
            losses[dominant] = losses.get(dominant, 0) + 1
    return cells, losses


def _primary(losses):
    return min(losses, key=lambda jid: (-losses[jid], jid)) if losses else None


def evaluate(baseline, device, sources, terrain, check):
    """Return frequency-specific areas and separate effective/loss features."""
    _modules()
    from interference import _PLCache

    options = baseline["provenance"]["parameters"]
    jammers = _active_jammers(sources)
    if device["status"] != "COMPLETE":
        return dict(status=device["status"], reasons=device["reasons"], computations=[])

    radio = device["radio_parameters"]
    cache = _PLCache(terrain, options["hour"], checkpoint=check)
    computations, estimated_pairs = [], 0
    service = "话音" if device["band"] == "HF" else "数据"
    for part in device["computations"]:
        check()
        frequency = part["freq_khz"]
        relevant = _relevant(jammers, frequency, radio["bw"])
        estimated_pairs += len(part["cells"]) * len(relevant)
        if estimated_pairs > MAX_PROPAGATION_PAIRS:
            raise FrozenCoverageError("INTERFERENCE_GRID_LIMIT", "所选设备的干扰格点预算超限，请减小覆盖半径或增大格距")
        cell_area = (part["cell_m"] / 1000) ** 2
        cells, losses = _cell_budgets(part, radio, service, relevant, cache, options, check)
        indexed = {(c["gx"], c["gy"]): c for c in cells}
        effective, suppressed = [], []
        for feature in part["geojson"]["features"]:
            check()
            properties = feature["properties"]
            cell = indexed[(properties["gx"], properties["gy"])]
            if cell["is_coverage_after"]:
                existing = deepcopy(feature)
                margin = cell["margin_after_db"]
                existing["properties"].update(margin_db=margin,
                    strength_class="STRONG" if margin >= 20 else "MEDIUM" if margin >= 10 else "WEAK")
                effective.append(existing)
            else:
                suppressed.append(deepcopy(feature))
        before_count = sum(c["is_coverage"] for c in cells)
        after_count = sum(c["is_coverage_after"] for c in cells)
        if before_count != len(effective) + len(suppressed) or after_count != len(effective):
            raise FrozenCoverageError("INTERFERENCE_GRID_PARTITION", "覆盖格面无法分解成有效区和压制区")
        primary = _primary(losses)
        computations.append(dict(freq_khz=frequency, before_area_km2=before_count * cell_area,
            after_area_km2=after_count * cell_area, suppressed_area_km2=(before_count-after_count) * cell_area,
            coverage_retention_pct=100 * after_count / before_count if before_count else None,
            dominant_interference_id=primary,
            dominant_interference_name=next((j.name for j in jammers if j.jid == primary), None),
            effective=effective, suppressed=suppressed, cells=cells))
    return dict(status="COMPLETE", reasons=[], computations=computations)


def _summary(frequency, cell_area, before_count, after_count, primary, name, cells):
    return dict(freq_khz=frequency, before_area_km2=before_count * cell_area,
                after_area_km2=after_count * cell_area, suppressed_area_km2=(before_count - after_count) * cell_area,
                coverage_retention_pct=100 * after_count / before_count if before_count else None,
                dominant_interference_id=primary, dominant_interference_name=name, cells=cells)


def evaluate_default(result, sources, terrain, check, *, pair_limit=DEFAULT_DEVICE_PAIRS,
                     time_budget_s=DEFAULT_TIME_BUDGET_S, clock=time.monotonic, progress=None):
    """计入方案冻结干扰源，为冻结覆盖中每台已计算设备生成受扰结果。

    全部设备共用一个传播损耗缓存：同站设备的格点相同，干扰源→格点损耗只算一次。
    无相关干扰源的设备直接沿用基准（UNAFFECTED，不做传播计算）；单台设备超出格点预算或
    整次作业超出时间预算时，该设备标为LIMIT并保留基准，其他设备照常完成。
    cells 只列出基准覆盖格：[gx, gy, 受扰后余量dB, 是否被压制]。
    """
    _modules()
    from interference import _PLCache

    options = result["provenance"]["parameters"]
    jammers = _active_jammers(sources)
    named = [dict(interference_id=j.jid, name=j.name) for j in jammers]
    cache = _PLCache(terrain, options["hour"], checkpoint=check) if jammers else None
    deadline = clock() + time_budget_s
    computed = [device for device in result["devices"] if device["status"] == "COMPLETE"]
    devices = []
    for index, device in enumerate(computed):
        check()
        if progress is not None:
            progress(index / max(1, len(computed)), device["device_id"])
        radio = device["radio_parameters"]
        service = "话音" if device["band"] == "HF" else "数据"
        entry = dict(device_id=device["device_id"], status="UNAFFECTED", reason="", computations=[])

        def checked():
            check()
            if clock() > deadline:
                raise _DeviceLimit("超过本次受扰覆盖时间预算，保留基准覆盖")

        try:
            if clock() > deadline:
                raise _DeviceLimit("超过本次受扰覆盖时间预算，保留基准覆盖")
            parts = []
            for part in device["computations"]:
                frequency = part["freq_khz"]
                cell_area = (part["cell_m"] / 1000) ** 2
                covered = sum(1 for cell in part["cells"] if cell["is_coverage"])
                relevant = _relevant(jammers, frequency, radio["bw"])
                if not relevant:
                    parts.append(_summary(frequency, cell_area, covered, covered, None, None, []))
                    continue
                if len(part["cells"]) * len(relevant) > pair_limit:
                    raise _DeviceLimit("相关干扰源与覆盖格点数量超过单台设备预算，保留基准覆盖；可增大格距后重新计算")
                cells, losses = _cell_budgets(part, radio, service, relevant, cache, options, checked)
                after = sum(1 for cell in cells if cell["is_coverage_after"])
                primary = _primary(losses)
                compact = [[cell["gx"], cell["gy"], round(cell["margin_after_db"], 4), bool(cell["suppressed_by_interference"])]
                           for cell in cells if cell["is_coverage"]]
                parts.append(_summary(frequency, cell_area, covered, after, primary,
                                      next((j.name for j in jammers if j.jid == primary), None), compact))
                if compact:
                    # 没有基准达标格时干扰无可压制，仍按未受影响处理。
                    entry["status"] = "AFFECTED"
            entry["computations"] = parts
        except _DeviceLimit as exc:
            entry.update(status="LIMIT", reason=str(exc), computations=[])
        except FrozenCoverageError as exc:
            entry.update(status="FAILED", reason=str(exc), computations=[])
        devices.append(entry)
    if progress is not None:
        progress(1.0, "")
    incomplete = any(row["status"] in ("LIMIT", "FAILED") for row in devices)
    status = "NO_SOURCES" if not jammers else "PARTIAL" if incomplete else "COMPLETE"
    return dict(version=DEFAULT_VERSION, status=status, sources=named, devices=devices)
