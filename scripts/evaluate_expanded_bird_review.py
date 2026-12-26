"""使用统一的 Rust 特征扩充国内训练组，复测 320 像素复核，输出写入 expanded/native/。"""

import argparse
import json
from collections import Counter
from pathlib import Path

import numpy as np

from evaluate_bird_review import candidates, choose, train


def read(path):
    return json.loads(path.read_bytes())


def normalized(x):
    x = np.asarray(x, dtype=np.float32)
    lengths = np.linalg.norm(x, axis=-1, keepdims=True)
    if x.shape[-1] != 512 or not np.isfinite(x).all() or not (lengths > 0).all():
        raise ValueError("320 特征无效")
    return x / lengths


def check_split(training, tests):
    for key in ("observer", "id", "sha256", "url"):
        shared = {r[key] for r in training} & {r[key] for r in tests}
        if shared:
            raise ValueError(f"训练与评估重复 {key}，共 {len(shared)} 项")


def quality(row, output):
    """只筛选增补训练图。小目标和漏检在测试集中照常计分。"""
    if "bbox" not in output:
        return "miss"
    if output["boxes"] != 1:
        return "multiple"
    b = output["bbox"]
    w = (b["x2"] - b["x1"]) * row["width"]
    h = (b["y2"] - b["y1"]) * row["height"]
    return "tiny" if min(w, h) < 32 else "keep"


def load_data(folder):
    data = folder / "expanded"
    labels = read(folder / "labels.json")
    original = read(folder.parent / "rerank-data.json")
    previous = read(folder / "fresh/records.json")
    added = read(data / "records.json")
    rejected = set(read(data / "screened.json"))
    extra = [q for q in added if q["split"] == "train" and q["id"] not in rejected]
    blind = [q for q in added if q["split"] == "blind" and q["id"] not in rejected]
    old_train = [q for q in original if q["group"] == "dev"]
    old_test = [q for q in original if q["group"].endswith("test")]
    check_split(old_train + extra, old_test + previous + blind)
    check_split(original + previous, blind)
    prior = {q["id"]: q for q in original + previous}
    for key in ("id", "url", "sha256"):
        ids = [r[key] for r in original + previous + added]
        if len(ids) != len(set(ids)):
            raise ValueError(f"照片重复 {key}")

    # Rust 重算旧开发组和所有可能触发的候选。缺失时不允许回退到旧运行时。
    with np.load(data / "native.npz") as vectors:
        features = dict(zip(vectors["ids"], normalized(vectors["features"]), strict=True))
        if len(features) != len(vectors["ids"]):
            raise ValueError("旧组 Rust 特征 ID 重复")
    base_train = [prior[q["id"]] for q in labels if q["group"] == "dev" and q["bbox"]]
    top = {
        q["id"]: list(zip(q["classes"], q["scores"]))
        for q in labels if q["group"].endswith("test")
    }
    fresh = {q["id"]: q for q in read(folder / "fresh/output.json")}
    checks = {}
    for q in previous + extra + blind:
        uid = q["id"]
        if uid in fresh:
            top[uid] = fresh[uid].get("top", [])
            if not top[uid]:
                continue
        output = read(data / "output" / f"{uid}.json")
        if output["id"] != uid:
            raise ValueError("特征与照片 ID 不一致")
        if q.get("split") == "train":
            checks[uid] = quality(q, output)
        elif uid not in fresh:
            top[uid] = output.get("top", [])
        if "feature" in output:
            features[uid] = normalized(output["feature"])
    keep = [q for q in extra if checks[q["id"]] == "keep"]
    print("新增训练质检", Counter(checks.values()))
    print("新增训练地区", Counter(q["area"] for q in keep), "独立测试", len(blind))
    return base_train, keep, features, top, checks, blind


def predict(top, index, reliable, head, features):
    w, b = head
    predictions = {}
    for uid, ranking in top.items():
        _, allow = candidates(ranking, index, reliable)
        scores = features[uid] @ w + b if allow else None
        winner = choose(ranking, allow, index, scores)
        predictions[uid] = {"winner": winner, "called": bool(allow)}
    return predictions


def summarize(samples, top, predictions):
    ids = [q["id"] for q in samples]
    truth = {q["id"]: q["idx"] for q in samples}
    result = {
        "images": len(ids),
        "base": sum(bool(top[k]) and top[k][0][0] == truth[k] for k in ids),
        "top5": sum(any(i == truth[k] for i, _ in top[k]) for k in ids),
    }
    for name, values in predictions.items():
        for k in ids:
            choices = [i for i, _ in top[k]]
            if values[k]["winner"] not in (choices or [-1]):
                raise ValueError(f"首选不在原候选中 {k}")
        result[name] = {
            "correct": sum(values[k]["winner"] == truth[k] for k in ids),
            "calls": sum(values[k]["called"] for k in ids),
        }
    return result


def paired_summary(samples, predictions):
    """以观察者为单位成对重采样，估算扩充带来的逐图准确率差，单位为百分点。"""
    ids = [q["id"] for q in samples]
    truth = np.array([q["idx"] for q in samples])
    before, after = (np.array([predictions[key][k]["winner"] for k in ids])
                     for key in ("previous", "expanded"))
    delta = (after == truth).astype(int) - (before == truth).astype(int)
    observers, groups = np.unique([q["observer"] for q in samples], return_inverse=True)
    sizes = np.bincount(groups)
    changes = np.bincount(groups, weights=delta)
    rng = np.random.default_rng(42)
    bootstrap = []
    for _ in range(50):
        draw = rng.integers(len(sizes), size=(200, len(sizes)), dtype=np.int32)
        bootstrap.append(100 * changes[draw].sum(axis=1) / sizes[draw].sum(axis=1))
    return {
        "observers": len(observers),
        "changed": int((before != after).sum()),
        "fixed": int((delta > 0).sum()),
        "regressed": int((delta < 0).sum()),
        "delta_pp": float(delta.mean() * 100),
        "ci95_pp": np.quantile(np.concatenate(bootstrap), [0.025, 0.975]).tolist(),
    }


def evaluate(folder):
    data = folder / "expanded"
    dest = data / "native"
    dest.mkdir(exist_ok=True)
    original, added, features, top, checks, blind = load_data(folder)
    # 省级复测从经省级校正的 Top 5 开始，不将省份传入全国模式。
    db = read(Path(__file__).resolve().parents[1] / "src-tauri/resources/models/species_database.json")
    name_to_id = {entry["scientific_name"]: i for i, entry in enumerate(db)}
    province_top = {}
    for path in (folder / "province").glob("work-*.jsonl"):
        for line in path.read_bytes().splitlines():
            q = json.loads(line)
            uid = Path(q["path"]).stem
            if uid in top and q["beforeProvince"] is not None:
                province_top[uid] = [(name_to_id[k], v) for k, v in q["top5"]]

    results = {"training": checks, "national": {}, "province": {}}
    variants = {
        "previous": original,
        "mainland": original + [q for q in added if q["area"] == "CN"],
        "expanded": original + added,
    }
    for key, samples in variants.items():
        taxa, model, reliable, counts, wins = train(
            np.stack([features[q["id"]] for q in samples]),
            np.array([q["idx"] for q in samples]),
            np.array([q["observer"] for q in samples]),
        )
        index = {int(k): i for i, k in enumerate(taxa)}
        if len(index) != 252:
            raise ValueError("候选类别范围发生变化")
        n = predict(top, index, reliable, model, features)
        p = predict(province_top, index, reliable, model, features)
        results["national"][key] = n
        results["province"][key] = p
        np.savez_compressed(dest / f"{key}.npz", classes=taxa, weights=model[0],
                            bias=model[1], reliable=reliable, counts=counts, wins=wins)
        i, j = index[9090], index[9091]
        print(key, len(samples), "石䳭折外支持", wins[i, j], counts[i], wins[j, i], counts[j])
    test = [q for q in read(folder / "labels.json") if q["group"] == "test"]
    sets = {
        "main": test,
        "four_genera": [
            q for q in test
            if q["latin"].split()[0] in {"Saxicola", "Pericrocotus", "Phylloscopus", "Zosterops"}
        ],
        "previous_200": read(folder / "fresh/records.json"),
        "blind": blind,
        "blind_mainland": [q for q in blind if q["area"] == "CN"],
    }
    results["summary"] = {
        label: {
            **summarize(group, top, results["national"]),
            "expanded_vs_previous": paired_summary(group, results["national"]),
        }
        for label, group in sets.items() if group
    }
    for label, values in results["summary"].items():
        print(label, values)
    (dest / "results.json").write_text(json.dumps(results), encoding="utf8")
    return results


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path, nargs="?", default=Path("temp/china-birds/comparison"))
    args = parser.parse_args()
    evaluate(args.folder)
