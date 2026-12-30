"""Player photos keep the one HoopsMatic look: face-fill photos on #f0f0f2.

Fails if a face's CSS goes back to another grey, or to a crop made here."""
import re
import unittest
from pathlib import Path

CSS = (Path(__file__).resolve().parents[2] / "assets" / "styles.css").read_text(encoding="utf-8")


class HeadshotLook(unittest.TestCase):
    def test_faces_sit_on_the_approved_grey(self):
        for selector in (".visual-headshot", ".entity-portrait--player", ".lb-portrait-wrap--player"):
            rule = re.search(r"(?m)^" + re.escape(selector) + r"\s*\{([^}]*)\}", CSS)
            self.assertIsNotNone(rule, selector)
            self.assertRegex(rule.group(1), r"background:\s*#f0f0f2", selector)
            self.assertNotRegex(rule.group(1), r"transform|object-position:\s*(center )?top", selector)


if __name__ == "__main__":
    unittest.main()
