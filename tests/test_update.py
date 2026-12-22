"""python -m unittest discover tests"""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from update import drop_same_end, fix_title, split_from  # noqa: E402


class DropSameEnd(unittest.TestCase):
    def test_same_end_keeps_later_start(self):
        t = lambda s, e: {"start": s, "end": e}  # noqa: E731
        a, typo, good = t("2019-07-18", "2019-07-21"), t("2019-07-22", "2019-07-28"), t("2019-07-25", "2019-07-28")
        self.assertEqual(drop_same_end([good, typo, a]), [a, good])

    def test_titles(self):
        self.assertEqual([fix_title(t) for t in ("1917.0", "M3GAN 2.0")], ["1917", "M3GAN 2.0"])
        self.assertEqual(split_from("Jumanji: Open World 12.23-tól"), ("Jumanji: Open World", "12.23-tól"))
        self.assertEqual(split_from("Dune"), ("Dune", None))


if __name__ == "__main__":
    unittest.main()
