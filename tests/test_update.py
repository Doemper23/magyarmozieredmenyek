"""python -m unittest discover tests"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from update import drop_same_end  # noqa: E402


class DropSameEnd(unittest.TestCase):
    def test_same_end_keeps_later_start(self):
        t = lambda s, e: {"start": s, "end": e}  # noqa: E731
        a, typo, good = t("2019-07-18", "2019-07-21"), t("2019-07-22", "2019-07-28"), t("2019-07-25", "2019-07-28")
        self.assertEqual(drop_same_end([good, typo, a]), [a, good])


if __name__ == "__main__":
    unittest.main()
