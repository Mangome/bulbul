import unittest

import numpy as np

from evaluate_bird_specialists import (
    Head, fit_oof, fit_pair, limit_to_genera, observer_weights, rerank, skip_covered,
    specialist_candidates, unit,
)


class SpecialistTest(unittest.TestCase):
    def test_equal_species_and_observer_weights(self):
        y = np.array([1, 1, 1, -1])
        people = np.array(["a", "a", "b", "a"])
        np.testing.assert_allclose(observer_weights(y, people), [0.125, 0.125, 0.25, 0.5])
        with self.assertRaises(ValueError):
            observer_weights(y[:2], people[:2])

    def test_votes_count_observers_and_oof_hides_all_their_images(self):
        people = np.array([f"{3*k:x}" for k in range(10)] + ["0"])
        y = np.array([1] * 5 + [-1] * 5 + [1])
        rng = np.random.default_rng(11)
        x = rng.normal(size=(11, 4))
        x[:, 0] = y * 10
        head, scores = fit_oof(x, y, people, 1.0)
        self.assertEqual(head.observers, (5, 5))
        self.assertEqual(head.votes, (5, 5))
        self.assertTrue(head.eligible())
        hidden = np.isin(people, ["0", "f"])
        w, b = fit_pair(x[~hidden], y[~hidden], people[~hidden], 1.0)
        np.testing.assert_allclose(scores[hidden], x[hidden] @ w + b)
        self.assertIsNone(fit_oof(x, y, np.where(y > 0, "0", "3"), 1.0))

    def test_requires_two_sided_support(self):
        for votes, counts in [((5, 10), (10, 10)), ((6, 7), (11, 13)), ((4, 7), (4, 7))]:
            self.assertFalse(Head(np.ones(1), 0, votes, counts).eligible())
        self.assertTrue(Head(np.ones(1), 0, (6, 6), (10, 10)).eligible())

    def test_both_candidate_orders_and_ties(self):
        heads = {(1, 2): Head(np.ones(1), 0, (5, 5), (5, 5))}
        for i, j, sign in [(1, 2, -1), (2, 1, 1)]:
            top = [(i, 0.4), (j, 0.4), (3, 0.1), (4, 0.07), (5, 0.03)]
            self.assertEqual(rerank(top, {}, heads, 1, lambda: np.array([sign]))["winner"], j)
            self.assertEqual(rerank(top, {}, heads, 1, lambda: np.array([0]))["winner"], i)
            # 专项分替代本对通用分，不重复叠加。
            self.assertEqual(rerank(top, {1: 5}, heads, 1, lambda: np.array([-sign]))["winner"], i)

    def test_skip_and_fallback(self):
        def no_access():
            self.fail("无需调用专项模型")
        top = [(1, 0.6), (2, 0.23), (3, 0.10), (4, 0.05), (5, 0.02)]
        heads = {(1, 3): Head(np.ones(1), 0, (5, 5), (5, 5))}
        self.assertEqual(specialist_candidates(top, heads, 0.2), [])
        self.assertEqual(rerank(top, {1: 2.0}, heads, 1, no_access),
                         dict(winner=2, called=True, specialist=False))
        for scores in ([], top[:2], [(1, 0.85), *top[1:]], [(1, 0.09), *top[1:]]):
            res = rerank(scores, {}, heads, 1, no_access)
            self.assertFalse(res["called"])
            self.assertEqual(res["winner"], 1 if scores else -1)

    def test_invalid_features(self):
        for v in ([0, 0], [np.nan, 1], [np.inf, 0]):
            with self.assertRaises(ValueError):
                unit(v)

    def test_skip_removes_only_replaced_competitor(self):
        top = [(1, 0.4), (2, 0.28), (3, 0.22), (4, 0.05), (5, 0.01)]
        heads = {(1, 2): Head(np.ones(1), 0, (5, 5), (5, 5))}
        res = skip_covered(top, {1: 5.0, 2: 1.0}, heads)
        self.assertEqual(res, dict(winner=3, called=True, specialist=False))

    def test_limited_route_uses_only_original_first_candidate(self):
        ranks = {"x": [(2, 0.4), (1, 0.3)], "y": [(1, 0.4), (2, 0.3)], "z": []}
        original = dict(x=1, y=2, z=-1)
        combined = dict(x=2, y=1)
        limited = limit_to_genera(ranks, original, combined, {2})
        self.assertEqual(limited, dict(x=2, y=2, z=-1))


if __name__ == "__main__":
    unittest.main()
