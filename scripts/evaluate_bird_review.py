"""从本地鸟种评估快照验证 320 像素复核。只使用开发组学习参数和成对保护规则。"""

import argparse
import json
from pathlib import Path

import numpy as np


def fit(x, y, size):
    """各物种等权，复现前一轮分类头的权重总和与正则系数。"""
    target = np.eye(size)[y]
    count = target.sum(axis=0)
    weight = 1 / count[y]
    # 原评估用布尔掩码的长度作归一化常数。保持相同的有效正则强度，
    # 以便逐项核对旧分类头。新增评估照片时不改变这个常数。
    weight *= 8333 / weight.sum()
    center = np.average(x, axis=0, weights=weight)
    prior = np.average(target, axis=0, weights=weight)
    centered = x - center
    lhs = centered.T * weight
    w = np.linalg.solve(lhs @ centered + np.eye(x.shape[1]), lhs @ (target - prior))
    return w, prior - center @ w


def train(features, labels, observers):
    """每一侧都需要至少五名观察者，且多数观察者的折外结果支持本种。"""
    species, y = np.unique(labels, return_inverse=True)
    n = len(species)
    folds = np.array([int(key, 16) // 3 % 5 for key in observers])
    held = np.full((len(y), n), np.nan)
    for k in range(5):
        train_mask = folds != k
        w, b = fit(features[train_mask], y[train_mask], n)
        scores = features[~train_mask] @ w + b
        scores[:, np.bincount(y[train_mask], minlength=n) == 0] = np.nan
        held[~train_mask] = scores

    wins = np.zeros((n, n), dtype=int)
    counts = np.zeros(n, dtype=int)
    for i in range(n):
        # 同一个人即使拍了多张，也只能投一票。平分和折内缺类都不算支持。
        group = observers[y == i]
        people = np.unique(group)
        values = held[y == i]
        if len(people) < len(values):
            values = np.stack([values[group == p].mean(0) for p in people])
        counts[i] = len(people)
        wins[i] = (values[:, i, None] > values).sum(axis=0)
    reliable = (counts[:, None] >= 5) & (wins * 2 > counts[:, None])
    return species, fit(features, y, n), reliable & reliable.T, counts, wins


def candidates(top, index, reliable):
    """决定是否调用模型，不读取待识别图片的特征、标签或地理位置。"""
    if len(top) != 5 or not 0.10 <= top[0][1] < 0.85 or top[0][0] not in index:
        return [], []
    first = index[top[0][0]]
    if top[1][1] * 2 < top[0][1]:
        return [], []
    old = [k for k, (ident, _) in enumerate(top[1:], 1) if ident in index]
    safe = [
        k for k in old
        if top[k][1] * 2 >= top[0][1] and reliable[first, index[top[k][0]]]
    ]
    return old, safe


def choose(top, competitors, index, scores):
    if not competitors:
        return top[0][0] if top else -1
    # 不触碰其余候选，不以分类头分数替代应用置信度。打平保持原首选。
    def value(k):
        ident, prob = top[k]
        return np.log(max(prob, 1e-25)) + 8 * scores[index[ident]]

    return top[max([0, *competitors], key=value)][0]


def main(folder):
    def read(path):
        return json.loads((folder / path).read_bytes())

    labels = read("labels.json")
    rows = [q for q in labels if q["bbox"]]
    assert np.load(folder / "res320-done.npy").all()
    x = np.load(folder / "res320.npy")
    assert x.shape == (len(rows), 512) and np.isfinite(x).all()
    x /= np.maximum(np.linalg.norm(x, axis=1, keepdims=True), 1e-12)
    dev = [q for q in rows if q["group"] == "dev"]
    training = set(q["observer"] for q in labels if q["group"] == "dev")
    taxa, (w, b), reliable, counts, wins = train(
        x[[q["group"] == "dev" for q in rows]],
        np.array([q["idx"] for q in dev]),
        np.array([q["observer"] for q in dev]),
    )
    index = {int(ident): k for k, ident in enumerate(taxa)}
    # 核对类别顺序和全量开发组重拟合的权重，复用上一轮同一分类头。
    head = np.fromfile(folder / "res320.head", dtype="<f4").reshape(len(taxa), -1)
    assert all(read_map == index.get(i, -1) for i, read_map in enumerate(read("map.json")))
    np.testing.assert_allclose(head, np.column_stack((w.T, b)), atol=1e-6)
    i, j = index[9090], index[9091]
    print("黑喉与东亚石䳭折外支持数", wins[i, j], counts[i], wins[j, i], counts[j])
    result = {}

    def run(q, top, get_scores):
        assert q["observer"] not in training and q["id"] not in result
        old, safe = candidates(top, index, reliable)
        scores = get_scores() if old else None
        result[q["id"]] = {
            "base": top[0][0] if top else -1,
            "old": choose(top, old, index, scores),
            "safe": choose(top, safe, index, scores),
            "active": bool(old),
            "allowed": safe,
        }

    pos = {q["id"]: i for i, q in enumerate(rows)}
    for q in labels:
        if q["group"].endswith("test"):
            top = list(zip(q["classes"], q["scores"]))
            run(q, top, lambda: x[pos[q["id"]]] @ w + b)

    def report(name, photos):
        totals = []
        for mode in ("base", "old", "safe"):
            totals.append(sum(result[q["id"]][mode] == q["idx"] for q in photos))
        calls = [
            sum(bool(result[q["id"]][key]) for q in photos)
            for key in ("active", "allowed")
        ]
        print(name, len(photos), "正确数（当前、旧、新）", totals, "调用数（旧、新）", calls)

    test = [q for q in labels if q["group"] == "test"]
    report("主集", test)
    report("东亚石䳭", [q for q in test if q["idx"] == 9091])
    report("黑喉石䳭", [q for q in test if q["idx"] == 9090])
    report("低频组", [q for q in labels if q["group"] == "low-test"])
    if (folder / "fresh/output.json").exists():
        outputs = {q["id"]: q for q in read("fresh/output.json")}
        fresh = read("fresh/records.json")
        for q in fresh:
            r = outputs[q["id"]]
            run(q, r.get("top", []), lambda: r["extra"]["values"])
        report("新增照片", fresh)
        report("新观察者", [q for q in fresh if q["new"]])

    (folder / "guard.json").write_text(json.dumps(result), encoding="utf8")
    np.save(folder / "reliable.npy", reliable)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, nargs="?", default=Path("temp/china-birds/comparison"))
    main(parser.parse_args().folder)
