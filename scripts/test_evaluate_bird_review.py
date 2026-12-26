import unittest

import numpy as np

from evaluate_bird_review import candidates, choose, train
from evaluate_expanded_bird_review import check_split, paired_summary, quality, summarize


class ReviewTest(unittest.TestCase):
    def test_bootstrap_keeps_one_observers_photos_together(self):
        rows = [dict(id=k, idx=1, observer="same") for k in "abc"]
        predictions = {
            "previous": {k: {"winner": v} for k, v in zip("abc", [2, 1, 2])},
            "expanded": {k: {"winner": v} for k, v in zip("abc", [1, 2, 3])},
        }
        self.assertEqual(
            paired_summary(rows, predictions),
            dict(observers=1, changed=3, fixed=1, regressed=1, delta_pp=0, ci95_pp=[0, 0]),
        )

    def test_training_and_holdout_are_disjoint(self):
        a = dict(observer="one", id="1", sha256="abc", url="first")
        b = dict(observer="two", id="2", sha256="def", url="second")
        check_split([a], [b])
        for key in a:
            with self.subTest(key=key), self.assertRaisesRegex(ValueError, key):
                check_split([a], [dict(b, **{key: a[key]})])

    def test_screen_training_boxes_only(self):
        row = dict(width=128, height=256)
        frame = dict(boxes=1, bbox=dict(x1=0, x2=0.25, y1=0, y2=0.125))
        self.assertEqual(quality(row, {}), "miss")
        self.assertEqual(quality(row, dict(frame, boxes=2)), "multiple")
        self.assertEqual(quality(dict(row, width=127), frame), "tiny")
        self.assertEqual(quality(row, frame), "keep")

    def test_summary_keeps_misses_and_rejects_new_candidates(self):
        rows = [dict(id="a", idx=4), dict(id="b", idx=3)]
        top = {"a": [(3, 0.4), (4, 0.3)], "b": []}
        results = {"a": dict(winner=4, called=True), "b": dict(winner=-1, called=False)}
        self.assertEqual(
            summarize(rows, top, {"model": results}),
            {"images": 2, "base": 0, "top5": 1, "model": {"correct": 1, "calls": 1}},
        )
        results["a"]["winner"] = 5
        with self.assertRaises(ValueError):
            summarize(rows, top, {"model": results})

    def test_only_supported_close_candidates_can_win(self):
        top = [(7, 0.4), (8, 0.3), (9, 0.2), (10, 0.08), (11, 0.02)]
        index = {7: 0, 8: 1, 9: 2, 10: 3}
        reliable = np.ones((4, 4), dtype=bool)
        reliable[0, 1] = False
        old, safe = candidates(top, index, reliable)
        self.assertEqual(old, [1, 2, 3])
        self.assertEqual(safe, [2])
        self.assertEqual(choose(top, safe, index, [0, 2, 1, 3]), 9)
        self.assertEqual(choose(top, [], index, None), 7)
        self.assertEqual(candidates([], index, reliable), ([], []))
        for score in (0.09, 0.85):
            self.assertEqual(candidates([(7, score), *top[1:]], index, reliable), ([], []))

    def test_repeated_observer_cannot_replace_missing_observers(self):
        features = np.repeat(np.eye(3), 5, axis=0)
        labels = np.repeat([10, 20, 30], 5)
        observers = np.array([f"{i*3:x}" for i in range(15)])
        observers[14] = observers[13]
        _, _, allowed, counts, _ = train(features, labels, observers)
        self.assertEqual(counts.tolist(), [5, 5, 4])
        self.assertTrue(allowed[0, 1])
        self.assertFalse(allowed[0, 2])
        self.assertTrue(np.array_equal(allowed, allowed.T))
        features[5:10] = features[:5]
        _, _, allowed, _, _ = train(features, labels, observers)
        self.assertFalse(allowed[0, 1])


if __name__ == "__main__":
    unittest.main()
