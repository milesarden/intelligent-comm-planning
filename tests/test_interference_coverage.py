"""Interference overlays preserve the original grid and isolate suppressed cells."""
from copy import deepcopy
import math
import unittest

from app import interference_coverage as overlay
from app.coverage_field_surface import signal_values


class CoverageInterferenceTest(unittest.TestCase):
    def sample(self, frequency, band):
        overlay._modules()
        radio = {"tx_dbm": 30, "gain": 0, "sens": -105, "bw": 3}
        service = "话音" if band == "HF" else "数据"
        cells = [dict(gx=x, gy=0, **signal_values(radio, 98, frequency, service, 0))
                 for x in (-1, 1)]
        geojson = {"features": [
            {"properties": cell, "geometry": {"type": "Polygon",
             "coordinates": [[[114, 37], [114.1, 37], [114.1, 37.1], [114, 37]]]}}
            for cell in cells]}
        baseline = {"provenance": {"parameters": {"hour": 12, "margin_min_db": 0, "rx_height_m": 2}}}
        device = {"status": "COMPLETE", "band": band, "radio_parameters": radio, "computations": [
            {"freq_khz": frequency, "cell_m": 1000, "origin": [114, 37], "cells": cells, "geojson": geojson}]}
        return baseline, device

    def source(self, frequency, **changes):
        return dict(dict(interference_id="J-1", name="干扰源", lon=114, lat=37,
            antenna_height_m=2, center_freq_khz=frequency, bandwidth_khz=3,
            antenna_gain_dbi=0, tx_power_dbm=62, interference_type="NARROWBAND",
            pattern_type="DIRECTIONAL", azimuth_deg=90, duty_cycle=1, active=True), **changes)

    def test_disabled_and_isolated_sources_match_baseline(self):
        baseline, device = self.sample(340000, "VUHF")
        original = deepcopy(device)
        for sources in ([], [self.source(340000, active=False)], [self.source(3000)]):
            part = overlay.evaluate(baseline, device, sources, None, lambda: None)["computations"][0]
            self.assertEqual(part["before_area_km2"], 2)
            self.assertEqual(part["after_area_km2"], 2)
            self.assertEqual(part["effective"], original["computations"][0]["geojson"]["features"])
            self.assertEqual(part["suppressed"], [])
            self.assertTrue(all(row["interference_dbm"] is None for row in part["cells"]))
        self.assertEqual(device, original)

    def plan_result(self, *bands):
        """多台已计算设备组成的冻结覆盖结果（构造格点，不作为实测证据）。"""
        devices, baseline = [], None
        for index, (frequency, band) in enumerate(bands):
            baseline, device = self.sample(frequency, band)
            devices.append({**device, "device_id": "D%d" % (index + 1)})
        return {"provenance": baseline["provenance"], "devices": devices}

    def test_default_marks_each_device_affected_or_unaffected_in_one_pass(self):
        from unittest.mock import patch

        result = self.plan_result((340000, "VUHF"), (3000, "HF"))
        original = deepcopy(result)
        with patch("interference._PLCache.loss", return_value=125):
            product = overlay.evaluate_default(result, [self.source(340000)], None, lambda: None)
        self.assertEqual(product["version"], overlay.DEFAULT_VERSION)
        self.assertEqual(product["status"], "COMPLETE")
        self.assertEqual(product["sources"], [{"interference_id": "J-1", "name": "干扰源"}])
        affected, unaffected = product["devices"]
        self.assertEqual(affected["status"], "AFFECTED")
        part = affected["computations"][0]
        self.assertEqual((part["before_area_km2"], part["after_area_km2"], part["coverage_retention_pct"]), (2, 1, 50))
        self.assertEqual(part["dominant_interference_id"], "J-1")
        # 只列基准达标格；朝向干扰源一侧（gx=1）被压制。
        self.assertEqual([(cell[0], cell[3]) for cell in part["cells"]], [(-1, False), (1, True)])
        self.assertTrue(all(math.isfinite(cell[2]) for cell in part["cells"]))
        self.assertEqual(unaffected["status"], "UNAFFECTED")
        self.assertEqual(unaffected["computations"][0]["cells"], [])
        self.assertEqual(unaffected["computations"][0]["after_area_km2"], unaffected["computations"][0]["before_area_km2"])
        self.assertEqual(result, original)

    def test_default_without_sources_keeps_every_device_unaffected(self):
        result = self.plan_result((340000, "VUHF"))
        product = overlay.evaluate_default(result, [], None, lambda: None)
        self.assertEqual(product["status"], "NO_SOURCES")
        self.assertEqual(product["sources"], [])
        self.assertEqual([row["status"] for row in product["devices"]], ["UNAFFECTED"])

    def test_default_device_limit_and_time_budget_keep_baseline_per_device(self):
        from unittest.mock import patch

        result = self.plan_result((340000, "VUHF"), (3000, "HF"))
        with patch("interference._PLCache.loss", return_value=125):
            limited = overlay.evaluate_default(result, [self.source(340000)], None, lambda: None, pair_limit=1)
        self.assertEqual(limited["status"], "PARTIAL")
        self.assertEqual([row["status"] for row in limited["devices"]], ["LIMIT", "UNAFFECTED"])
        self.assertEqual(limited["devices"][0]["computations"], [])
        self.assertTrue(limited["devices"][0]["reason"])
        ticks = iter(range(100))
        with patch("interference._PLCache.loss", return_value=125):
            late = overlay.evaluate_default(result, [self.source(340000)], None, lambda: None,
                                            time_budget_s=0, clock=lambda: next(ticks))
        self.assertEqual(late["status"], "PARTIAL")
        self.assertTrue(all(row["status"] == "LIMIT" for row in late["devices"]))

    def test_default_shares_propagation_between_colocated_devices(self):
        from unittest.mock import patch

        result = self.plan_result((340000, "VUHF"), (340000, "VUHF"))
        calls = []

        def loss(*args, **kwargs):
            calls.append(args)
            return (125.0, True, 0.0, None)

        with patch("interference.vuhf_path_loss", side_effect=loss):
            product = overlay.evaluate_default(result, [self.source(340000)], None, lambda: None)
        self.assertEqual([row["status"] for row in product["devices"]], ["AFFECTED", "AFFECTED"])
        # 两台设备格点相同：干扰源到每个格点的损耗只计算一次。
        self.assertEqual(len(calls), 2)

    def test_directional_interference_suppresses_one_side_in_both_bands(self):
        from unittest.mock import patch

        for frequency, band in ((3000, "HF"), (340000, "VUHF")):
            baseline, device = self.sample(frequency, band)
            with patch("interference._PLCache.loss", return_value=125):
                result = overlay.evaluate(baseline, device, [self.source(frequency)],
                                          None, lambda: None)
            part = result["computations"][0]
            self.assertEqual(part["before_area_km2"], 2)
            self.assertEqual(part["after_area_km2"], 1)
            self.assertEqual(part["coverage_retention_pct"], 50)
            self.assertEqual(part["dominant_interference_id"], "J-1")
            self.assertEqual(part["suppressed"][0]["properties"]["gx"], 1)
            self.assertTrue(all(math.isfinite(row["sinr_db"]) for row in part["cells"]))
