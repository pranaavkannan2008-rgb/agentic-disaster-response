"""
Unit Tests for Monte Carlo Georeferencing Error Budget (tests/test_error_budget.py)
"""

from __future__ import annotations

import unittest

from src.error_budget import estimate_detection_error_budget, project_pixel_ned


class TestErrorBudget(unittest.TestCase):
    def test_nadir_projection_center_zero_offset(self) -> None:
        north_m, east_m = project_pixel_ned(
            u=960.0,
            v=540.0,
            altitude_agl_m=80.0,
            yaw_deg=25.0,
            pitch_deg=-90.0,
            roll_deg=0.0,
        )
        self.assertAlmostEqual(north_m, 0.0, places=3)
        self.assertAlmostEqual(east_m, 0.0, places=3)

    def test_monte_carlo_error_budget_bounds_and_determinism(self) -> None:
        a = estimate_detection_error_budget(n_trials=120, seed=77)
        b = estimate_detection_error_budget(n_trials=120, seed=77)
        self.assertEqual(a, b)
        self.assertGreater(a["mean_error_m"], 0.5)
        self.assertLess(a["mean_error_m"], 10.0)
        self.assertGreaterEqual(a["cep90_m"], a["mean_error_m"])


if __name__ == "__main__":
    unittest.main()
