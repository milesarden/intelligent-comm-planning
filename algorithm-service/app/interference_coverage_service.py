"""Persistent, plan-scoped interference products kept outside baseline coverage caches."""

import logging
from threading import Event, Thread
from time import monotonic

from . import frozen_coverage_engine as coverage
from . import interference_coverage as engine
from .frozen_coverage_service import CoverageServiceError, _atomic, _hash, _id, _read
from .interference_analysis_engine import InterferenceParameterError, normalize_interference_sources
from .interference_frontend_models import InterferenceSceneVersion
from .interference_frontend_service import InterferenceSceneError, _decode_version, _session


def _sources(source, anchor, mode, scene_id, version_id, snapshot_hash):
    if mode == "FROZEN_PLAN":
        if any(value is not None for value in (scene_id, version_id, snapshot_hash)):
            raise CoverageServiceError("冻结方案模式不接受场景编号")
        rows = source["tables"].get("interference_source.csv", [])
        context = dict(mode=mode, label="冻结方案干扰源")
    else:
        if not all((scene_id, version_id, snapshot_hash)):
            raise CoverageServiceError("请选择已保存干扰场景、版本和快照摘要")
        try:
            with _session() as session:
                row = session.get(InterferenceSceneVersion, version_id)
                if row is None or row.scene_id != scene_id or row.task_id != anchor["task_id"]:
                    raise CoverageServiceError("干扰场景版本不存在或不属于当前任务", 2001, 404)
                scene = _decode_version(row)
        except InterferenceSceneError as exc:
            raise CoverageServiceError(str(exc), exc.code, exc.status) from exc
        if (scene["snapshot_hash"] != snapshot_hash or scene["plan_id"] != anchor["plan_id"]
                or scene["resource_revision"] != anchor["resource_revision"]
                or scene["resource_content_hash"] != anchor["resource_content_hash"]
                or _hash(scene["plan_snapshot"]["raw_snapshot"]) != anchor["raw_snapshot_sha256"]
                or _hash(scene["plan_snapshot"]["input_snapshot"]) != anchor["plan_input_sha256"]):
            raise CoverageServiceError("干扰场景与当前冻结方案不一致", 1205, 409)
        rows = [entry["source_row"] for entry in scene["interference_sources"]]
        context = dict(mode=mode, label=scene["name"], scene_id=scene_id, scene_version_id=version_id,
                       scene_snapshot_hash=snapshot_hash)
    # Disabled rows do not supply propagation parameters. Invalid status still fails validation.
    try:
        sources = normalize_interference_sources([row for row in rows if row.get("active") != "false"])
    except InterferenceParameterError as exc:
        raise CoverageServiceError(str(exc)) from exc
    context["interference_sources_hash"] = _hash(sources)
    return context, [{**row["parameters"], "interference_id": row["interference_id"], "name": row["name"]}
                     for row in sources]


def overlay(service, plan_id, query, *, operation, actor_id, audit_context):
    _id(query.device_id)
    cache = service.latest_cache(plan_id, query.task_id, query.snapshot_id,
                                 audit_context=audit_context, include_samples=True)
    if cache["state"] != "HIT":
        return dict(state=cache["state"], reason=cache["reason"], result=None)
    baseline = cache["result"]
    device = next((row for row in baseline["devices"] if row["device_id"] == query.device_id), None)
    if device is None:
        raise CoverageServiceError("所选设备不属于基准覆盖缓存", 2001, 404)
    source, anchor = service._source(plan_id, query.task_id, query.snapshot_id, audit_context=audit_context)
    if anchor != cache["anchor"]:
        raise CoverageServiceError("冻结方案覆盖来源已变化", 1205, 409)
    context, sources = _sources(source, anchor, query.interference_mode, query.scene_id,
                                query.scene_version_id, query.scene_snapshot_hash)
    provenance = dict(engine_version=engine.VERSION, baseline_cache_key=cache["cache_key"],
                      baseline_device_hash=_hash(device), anchor=anchor, device_id=query.device_id,
                      node_id=device["node_id"], parameters=cache["parameters"],
                      bandwidth_selection_hash=cache["bandwidth_selection_hash"], **context)
    key = "FCI-" + _hash(provenance)
    path = service.root / "interference" / (key + ".json")

    def project(result):
        return dict(state="HIT", reason="", result={**result, "computations": [
            {k: v for k, v in part.items() if k != "cells"} for part in result["computations"]]})

    def read():
        record = _read(path)
        result = record.get("result")
        if (not isinstance(result, dict) or result.get("provenance") != provenance
                or result.get("cache_key") != key or _hash(result) != record.get("digest")):
            raise CoverageServiceError("受扰覆盖缓存摘要校验失败", 5002, 503)
        return project(result)

    def status(state, reason):
        return dict(state=state, reason=reason, result=None)

    def run(job):
        deadline = monotonic() + 90

        def check():
            if job["cancel"].is_set() or service._stop.is_set():
                raise coverage.FrozenCoverageCancelled("已取消受扰覆盖计算")
            if monotonic() >= deadline:
                raise CoverageServiceError("受扰覆盖达到时间预算，请减少干扰源或调整基准网格", 1206, 409)

        try:
            terrain = coverage._CheckedTerrain(service.terrain(), check) if sources else None
            result = engine.evaluate(baseline, device, sources, terrain, check)
            check()
            if service.fingerprint() != anchor["terrain_fingerprint"]:
                raise CoverageServiceError("计算期间冻结 DEM 已变化", 1205, 409)
            result.update(cache_key=key, provenance=provenance)
            path.parent.mkdir(exist_ok=True)
            with service._interference_lock:
                check()
                _atomic(path, dict(result=result, digest=_hash(result)))
                job.update(state="HIT", reason="")
        except coverage.FrozenCoverageCancelled as exc:
            with service._interference_lock:
                job.update(state="CANCELLED", reason=str(exc))
        except (coverage.FrozenCoverageError, ArithmeticError, ValueError) as exc:
            with service._interference_lock:
                job.update(state="FAILED", reason=str(exc))
        except Exception:
            logging.getLogger(__name__).exception("Interference coverage failed")
            with service._interference_lock:
                job.update(state="FAILED", reason="受扰覆盖计算失败，请查看服务日志")

    with service._interference_lock:
        existing = service._interference_job
        same_job = existing is not None and existing["key"] == key
        if existing and existing["state"] == "RUNNING" and operation == "DELETE":
            if not same_job or existing["actor_id"] != actor_id:
                raise CoverageServiceError("当前账号没有此计算的取消权限", 1103, 403)
            existing["cancel"].set()
            return status("RUNNING", "已请求取消，等待计算检查点")
        if path.is_file():
            return read()
        if operation != "POST":
            if same_job:
                return status(existing["state"], existing["reason"])
            return status("MISS", "当前设备尚无该干扰环境的覆盖结果")
        if existing and existing["state"] == "RUNNING":
            if same_job:
                return status("RUNNING", existing["reason"])
            raise CoverageServiceError("已有受扰覆盖计算正在运行，请稍后重试", 1206, 409)
        job = dict(key=key, actor_id=actor_id, cancel=Event(), state="RUNNING", reason="正在叠加冻结干扰源")
        service._interference_job = job
        Thread(target=run, args=(job,), name="frozen-interference-coverage", daemon=True).start()
        return status(job["state"], job["reason"])
