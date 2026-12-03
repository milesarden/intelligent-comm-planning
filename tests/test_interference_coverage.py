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
