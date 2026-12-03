"""Derive interference overlays from verified local-grid receiver budgets."""

import math
from copy import deepcopy

from .frozen_coverage_engine import FrozenCoverageError, _modules

VERSION = "INTERFERENCE-GRID-1"
MAX_PROPAGATION_PAIRS = 60_000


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


def evaluate(baseline, device, sources, terrain, check):
    """Return frequency-specific areas and separate effective/loss features."""
    _modules()
    from interference import FDR_CAP_DB, Jammer, _PLCache, fdr_db, interference_at

    options = baseline["provenance"]["parameters"]
    jammers = [Jammer(row) for row in sources]
    jammers = [j for j in jammers if j.active and j.duty > 0]
    if device["status"] != "COMPLETE":
        return dict(status=device["status"], reasons=device["reasons"], computations=[])

    radio = device["radio_parameters"]
    cache = _PLCache(terrain, options["hour"], checkpoint=check)
    computations, estimated_pairs = [], 0
    for part in device["computations"]:
        check()
        frequency = part["freq_khz"]
        relevant = [j for j in jammers if fdr_db(j.f, j.bw, frequency, radio["bw"]) < FDR_CAP_DB - 1e-9]
        estimated_pairs += len(part["cells"]) * len(relevant)
        if estimated_pairs > MAX_PROPAGATION_PAIRS:
            raise FrozenCoverageError("INTERFERENCE_GRID_LIMIT", "所选设备的干扰格点预算超限，请减小覆盖半径或增大格距")
        spacing = part["cell_m"]
        lon0, lat0 = part["origin"]
        dx = spacing / (111320 * math.cos(math.radians(lat0)))
        dy = spacing / 111320
        cell_area = (spacing / 1000) ** 2
        service = "话音" if device["band"] == "HF" else "数据"
        losses = {}
        cells = []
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
        primary = min(losses, key=lambda jid: (-losses[jid], jid)) if losses else None
        computations.append(dict(freq_khz=frequency, before_area_km2=before_count * cell_area,
            after_area_km2=after_count * cell_area, suppressed_area_km2=(before_count-after_count) * cell_area,
            coverage_retention_pct=100 * after_count / before_count if before_count else None,
            dominant_interference_id=primary,
            dominant_interference_name=next((j.name for j in jammers if j.jid == primary), None),
            effective=effective, suppressed=suppressed, cells=cells))
    return dict(status="COMPLETE", reasons=[], computations=computations)
