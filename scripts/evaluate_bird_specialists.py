"""训练国内近似种二分类器，只在已有 Top 5 内比较首选和竞争者。"""

import argparse
import csv
import json
from dataclasses import dataclass
from itertools import combinations
from pathlib import Path

import numpy as np

from evaluate_bird_review import candidates
from evaluate_expanded_bird_review import (
    check_split, load_data, normalized, paired_summary, read, summarize,
)


# 本轮沿用扩充前已选定的四个属和七对易混鸟种。只用开发组确定可训练的类别。
GENERA = ("Saxicola", "Phylloscopus", "Pericrocotus", "Zosterops")
EXTRA_PAIRS = (
    (7153, 7154), (7029, 7032), (7009, 7010), (7939, 7941),
    (9003, 9004), (2809, 2822), (9063, 9065),
)
MIN_RATIO = 0.20


def target_groups(training):
    groups = [{r["idx"] for r in training if r["latin"].split()[0] == g} for g in GENERA]
    return groups + [set(pair) for pair in EXTRA_PAIRS]


def unit(x):
    x = np.asarray(x, dtype=np.float64)
    norm = np.linalg.norm(x, axis=-1, keepdims=True)
    if not np.isfinite(norm).all() or not (norm > 0).all():
        raise ValueError("专项特征无效")
    return x / norm


def load_fused(path, base):
    with np.load(path) as f:
        ids = f["ids"]
        cls, patch = np.split(f["dino"], 2, axis=1)
        dino = unit(np.column_stack((unit(cls), unit(patch))))
        values = np.column_stack((np.stack([base[k] for k in ids]), dino, unit(f["bio"])))
        if values.shape != (len(ids), 1792) or len(set(ids)) != len(ids):
            raise ValueError("联合特征维度或 ID 不一致")
        return dict(zip(ids, unit(values), strict=True))


@dataclass
class Head:
    weight: np.ndarray
    bias: float
    votes: tuple
    observers: tuple

    def eligible(self):
        a, b = self.observers
        i, j = self.votes
        return min(a, b) >= 5 and i * 2 > a and j * 2 > b and (i / a + j / b) / 2 >= 0.60


def observer_weights(y, people):
    """每种鸟权重相同，同种每名观察者权重相同。"""
    weights = np.zeros(len(y))
    for sign in (-1, 1):
        mask = y == sign
        ids, inverse, counts = np.unique(people[mask], return_inverse=True, return_counts=True)
        if len(ids) == 0:
            raise ValueError("分折后有一类缺失")
        weights[mask] = 0.5 / len(ids) / counts[inverse]
    return weights


def fit_pair(x, y, people, regularization):
    """少样本岭回归。解样本数大小的线性方程，返回一条可直接使用的线性边界。"""
    weights = observer_weights(y, people)
    center = weights @ x
    scale = np.sqrt(weights * len(y))
    a = (x - center) * scale[:, None]
    gram = a @ a.T
    np.fill_diagonal(gram, gram.diagonal() + regularization * np.trace(gram) / len(y) + 1e-9)
    w = a.T @ np.linalg.solve(gram, scale * y)
    return w, float(-center @ w)


def fit_oof(x, y, people, regularization):
    """同一观察者始终在同一折，返回每张照片的折外分数和每侧的独立票数。"""
    folds = np.array([(int(p, 16) // 3) % 5 for p in people])
    scores = np.empty(len(y))
    for fold in np.unique(folds):
        test = folds == fold
        if len(np.unique(y[~test])) < 2:
            return None
        w, b = fit_pair(x[~test], y[~test], people[~test], regularization)
        scores[test] = x[test] @ w + b
    counts, votes = [], []
    for sign in (1, -1):
        mask = y == sign
        keys, inv = np.unique(people[mask], return_inverse=True)
        counts.append(len(keys))
        votes.append(int((np.bincount(inv, weights=sign * scores[mask]) > 0).sum()))
    return Head(*fit_pair(x, y, people, regularization), tuple(votes), tuple(counts)), scores


def learn(training, features, dev_top, groups):
    """共享一个正则强度及融合权重，使用开发组折外结果选择。"""
    target = set.union(*groups)
    by_class = {i: [q for q in training if q["idx"] == i] for i in target}
    pairs = sorted({pair for g in groups for pair in combinations(sorted(g), 2)})
    choices = []
    for reg in (0.1, 1.0, 10.0):
        heads, calibration = {}, []
        for i, j in pairs:
            rows = by_class[i] + by_class[j]
            if min(len({q["observer"] for q in by_class[t]}) for t in (i, j)) < 5:
                continue
            y = np.array([1 if q["idx"] == i else -1 for q in rows])
            x = np.stack([features[q["id"]] for q in rows]).astype(np.float64)
            people = np.array([q["observer"] for q in rows])
            result = fit_oof(x, y, people, reg)
            if result is None:
                continue
            head, scores = result
            heads[i, j] = head
            # 比较同一批折外样本，含后续可能禁用的种对，避免靠减少样本降低损失。
            weights = observer_weights(y, people) * len(rows)
            for q, score, sign, weight in zip(rows, scores, y, weights):
                ranking = dev_top[q["id"]]
                if len(ranking) != 5 or not 0.10 <= ranking[0][1] < 0.85:
                    continue
                a, p = ranking[0]
                if a not in (i, j):
                    continue
                other = j if a == i else i
                prob = dict(ranking).get(other, 0)
                if prob >= MIN_RATIO * p:
                    base = np.log(p / prob) * (1 if a == i else -1)
                    calibration.append((sign * base, sign * score, weight))
        if not calibration:
            raise ValueError("没有可用于专项校准的开发样本")
        base, margin, weight = np.array(calibration).T
        for alpha in np.arange(0, 12.01, 0.25):
            loss = np.average(np.logaddexp(0, -base - alpha * margin), weights=weight)
            choices.append((float(loss), float(alpha), reg, heads, len(calibration)))
    loss, alpha, reg, heads, n = min(choices, key=lambda q: q[:3])
    config = dict(reg=reg, alpha=alpha, loss=loss, calibration=n, pairs=len(heads),
                  eligible=sum(h.eligible() for h in heads.values()))
    return {k: h for k, h in heads.items() if h.eligible()}, config, heads


def specialist_candidates(top, heads, ratio):
    if len(top) != 5 or not 0.10 <= top[0][1] < 0.85:
        return []
    first, score = top[0]
    return [k for k, (j, p) in enumerate(top[1:], 1)
            if p >= ratio * score and tuple(sorted((first, j))) in heads]


def rerank(top, generic, heads, alpha, vector, ratio=MIN_RATIO):
    """generic 为可选的通用 320 相对分。专项覆盖对应种对，其余保持通用分。"""
    margins = dict(generic)
    selected = specialist_candidates(top, heads, ratio) if alpha > 0 else []
    for k in selected:
        i, j = top[0][0], top[k][0]
        h = heads[min(i, j), max(i, j)]
        score = h.weight @ vector() + h.bias
        margins[k] = alpha * (1 if j < i else -1) * score
    winner, best = (top[0][0] if top else -1), 0.0
    for k in sorted(margins):
        advantage = np.log(top[k][1] / top[0][1]) + margins[k]
        if advantage > best:
            winner, best = top[k][0], advantage
    return dict(winner=winner, called=bool(margins), specialist=bool(selected))


def skip_covered(top, generic, heads):
    """对照组只取消被替代的通用复核，隔离专项分类器本身的影响。"""
    covered = specialist_candidates(top, heads, MIN_RATIO)
    remaining = {k: v for k, v in generic.items() if k not in covered}
    return rerank(top, remaining, {}, 0, None)


def generic_margins(top, vector, model, index):
    _, allowed = candidates(top, index, model["reliable"])
    if not allowed:
        return {}
    scores = vector() @ model["weights"] + model["bias"]
    return {k: 8.0 * (scores[index[top[k][0]]] - scores[index[top[0][0]]]) for k in allowed}


def save_heads(dest, heads, config):
    keys = sorted(heads)
    if not keys:
        raise ValueError("没有通过折外验证的种对")
    np.savez_compressed(dest, pairs=keys, weights=np.stack([heads[k].weight for k in keys]),
                        bias=[heads[k].bias for k in keys], alpha=config["alpha"])


def train_models(training, dev_top, groups, variants, dest):
    models, settings = {}, {}
    with (dest / "pairs.csv").open("w", encoding="utf-8-sig", newline="") as f:
        writer = csv.writer(f)
        writer.writerow(["特征", "物种一", "物种二", "一支持票", "一总票", "二支持票", "二总票", "允许改判"])
        names = {q["idx"]: q["latin"] for q in training}
        for tag, features in variants.items():
            heads, cfg, all_heads = learn(training, features, dev_top, groups)
            save_heads(dest / f"{tag}.npz", heads, cfg)
            models[tag] = (heads, cfg["alpha"], features)
            settings[tag] = cfg
            print(tag, cfg, "石䳭", all_heads[9090, 9091].votes, all_heads[9090, 9091].observers)
            for (i, j), h in all_heads.items():
                writer.writerow([tag, names[i], names[j], h.votes[0], h.observers[0],
                                 h.votes[1], h.observers[1], int(h.eligible())])
    return models, settings

def limit_to_genera(top, general, combined, allowed):
    """探索性对照。路由只看应用首选，不能使用测试照片的物种标签。"""
    return {
        uid: combined[uid] if rank and rank[0][0] in allowed else general[uid]
        for uid, rank in top.items()
    }


def predict(top, features, general, models, reference, focus_genera):
    index = {int(code): j for j, code in enumerate(general["classes"])}
    output = {"app": {}, "general": {}}
    for tag in models:
        for suffix in ("_alone", "_half", "", "_skip"):
            output[tag + suffix] = {}
    for uid, ranking in top.items():
        output["app"][uid] = dict(winner=ranking[0][0] if ranking else -1, called=False)
        generic = generic_margins(ranking, lambda: features[uid], general, index)
        baseline = rerank(ranking, generic, {}, 0, None)
        if uid in reference and any(baseline[k] != reference[uid][k] for k in ("winner", "called")):
            raise ValueError(f"通用 320 基线未对齐 {uid}")
        output["general"][uid] = baseline
        for tag, (heads, alpha, vectors) in models.items():
            output[tag + "_skip"][uid] = skip_covered(ranking, generic, heads)
            for suffix, base, ratio in (("_alone", {}, MIN_RATIO), ("_half", generic, 0.5),
                                        ("", generic, MIN_RATIO)):
                output[tag + suffix][uid] = rerank(
                    ranking, base, heads, alpha, lambda: vectors[uid], ratio,
                )
    if "fused" in models:
        for suffix in ("", "_half"):
            output["four" + suffix] = limit_to_genera(
                top, output["general"], output["fused" + suffix], focus_genera,
            )
    return output


def compare(rows, top, output):
    scores = summarize(rows, top, output)
    for tag, pred in output.items():
        if tag in ("app", "general"):
            continue
        scores[tag]["specialist"] = sum(pred[q["id"]]["specialist"] for q in rows)
        baselines = ["general", "app"]
        if tag + "_skip" in output:
            baselines.append(tag + "_skip")
        for base in baselines:
            scores[tag]["vs_" + base] = paired_summary(
                rows, {"previous": output[base], "expanded": pred},
            )
    return scores


def evaluate(folder, only_320=False):
    snapshot = folder / "specialist"
    dest = snapshot / "only-320" if only_320 else snapshot
    dest.mkdir(parents=True, exist_ok=True)
    original, added, features, top, _, blind = load_data(folder)
    training = original + added
    labels = read(folder / "labels.json")
    previous = read(folder / "fresh/records.json")
    extra = read(snapshot / "new.json")
    check_split(read(folder.parent / "rerank-data.json") + previous
                + read(folder / "expanded/records.json"), extra)
    for q in extra:
        uid = q["id"]
        out = read(snapshot / "newout" / f"{uid}.json")
        if uid != out["id"]:
            raise ValueError("新留出照片和推理输出不一致")
        top[uid] = out.get("top", [])
        if top[uid]:
            features[uid] = normalized(out["feature"])
    with np.load(snapshot / "extra320.npz") as extra_features:
        if set(extra_features["ids"]) & features.keys():
            raise ValueError("重复的 320 特征 ID")
        features.update(zip(extra_features["ids"], normalized(extra_features["features"]), strict=True))
    dev_top = {
        q["id"]: list(zip(q["classes"], q["scores"])) for q in labels if q["group"] == "dev"
    }
    for q in added:
        dev_top[q["id"]] = read(folder / "expanded/output" / (q["id"] + ".json"))["top"]
    groups = target_groups(training)
    focus, hard = set.union(*groups), set.union(*groups[:4])
    variants = {"pair320": features}
    if not only_320:
        variants["fused"] = load_fused(snapshot / "features.npz", features)
    models, settings = train_models(training, dev_top, groups, variants, dest)
    with np.load(folder / "expanded/native/expanded.npz") as params:
        general = dict(params)
    reference = read(folder / "expanded/native/results.json")
    result = predict(top, features, general, models, reference["national"]["expanded"], hard)
    main = [q for q in labels if q["group"] == "test"]
    sets = {
        "main": main,
        "target": [q for q in main if q["idx"] in focus],
        "four": [q for q in main if q["idx"] in hard],
        **{key: [q for q in main if q["idx"] in group]
           for key, group in zip(GENERA, groups[:4])},
        "stejnegeri": [q for q in main if q["idx"] == 9091],
        "maurus": [q for q in main if q["idx"] == 9090],
        "previous_200": previous, "previous_282": blind, "extra": extra,
        "low": [q for q in labels if q["group"] == "low-test"],
    }
    summary = {k: compare(rows, top, result) for k, rows in sets.items()}
    db = read(Path(__file__).resolve().parents[1] / "src-tauri/resources/models/species_database.json")
    name_to_id = {row["scientific_name"]: i for i, row in enumerate(db)}
    province_top = {}
    for path in (folder / "province").glob("work-*.jsonl"):
        for line in path.read_bytes().splitlines():
            q = json.loads(line)
            uid = Path(q["path"]).stem
            if uid in top and q["beforeProvince"] is not None:
                province_top[uid] = [(name_to_id[k], v) for k, v in q["top5"]]
    provincial = predict(province_top, features, general, models, reference["province"]["expanded"], hard)
    group = [q for q in main if q["idx"] in (9090, 9091)]
    summary["province_50"] = compare(group, province_top, provincial)
    mapped = [q for q in previous if q["id"] in province_top]
    summary["province_196"] = compare(mapped, province_top, provincial)
    print("顺序", *result)
    for key, sample in summary.items():
        print(key, sample["images"], "命中", [sample[tag]["correct"] for tag in result],
              "调用", [sample[tag]["calls"] for tag in result],
              "纠正/改错", [(sample[tag]["vs_general"]["fixed"],
                              sample[tag]["vs_general"]["regressed"]) for tag in models])
    control = [q["id"] for q in labels if q["group"] == "ctrl-test"]
    calls = {tag: sum(pred[uid]["called"] for uid in control) for tag, pred in result.items()}
    report = dict(settings=settings, summary=summary, national=result, province=provincial,
                  nonbird=dict(images=len(control), calls=calls))
    (dest / "results.json").write_text(json.dumps(report), encoding="utf8")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, nargs="?", default=Path("temp/china-birds/comparison"))
    parser.add_argument("--only-320", action="store_true")
    args = parser.parse_args()
    evaluate(args.folder, args.only_320)
