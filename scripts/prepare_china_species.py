"""把 GBIF 的 eBird 中国鸟种计数快照转换成离线分类权重。查询参数见 docs/bird-identification.md。"""

import argparse
import json
from collections import Counter
from pathlib import Path


MODELS = Path(__file__).resolve().parents[1] / "src-tauri" / "resources" / "models"


def frequencies(pages):
    counts = Counter()
    names = set()
    total = None
    for page in pages:
        data = json.loads(page.read_text(encoding="utf-8"))
        if total is None:
            total = data["count"]
        facet, = data["facets"]
        if facet["field"] != "SCIENTIFIC_NAME" or data["count"] != total:
            raise ValueError(f"查询范围或统计字段不一致 {page}")
        for item in facet["counts"]:
            name = item["name"]
            if name in names:
                raise ValueError(f"重复的统计项 {name}")
            names.add(name)
            counts[" ".join(name.split()[:2])] += item["count"]
    if not total or sum(counts.values()) != total:
        raise ValueError("观测数与查询总数不符，请检查是否缺页")

    # 只调整先验，保留各自的模型类别和输出名称。
    counts["Sinosuthora webbiana"] += counts["Suthora webbiana"]
    tits = ("Parus major", "Parus minor", "Parus cinereus")
    shared = max(counts[name] for name in tits)
    for name in tits:
        counts[name] = shared
    return counts


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pages", nargs="+", type=Path, help="按学名分组的 GBIF JSON 响应")
    parser.add_argument("--output", type=Path, default=MODELS / "china_species_weights.tsv")
    parser.add_argument("--world", nargs="+", type=Path, help="相同时段、相同筛选条件的全球分页")
    parser.add_argument("--rerank-output", type=Path, default=MODELS / "china_species_rerank.tsv")
    args = parser.parse_args()
    counts = frequencies(args.pages)
    world = frequencies(args.world) if args.world else None
    database = json.loads((MODELS / "species_database.json").read_text(encoding="utf-8"))
    lines = [
        "# Derived from eBird Observation Dataset, Cornell Lab of Ornithology, via GBIF, "
        "https://doi.org/10.15468/aomfnb (CC BY 4.0, https://creativecommons.org/licenses/by/4.0/)",
        "# CN 2010-2022, grouped into tiers with taxonomy adjustments. See docs/bird-identification.md.",
        "# class_id (1-based)\tscientific_name\tweight",
    ]
    rerank = [
        lines[0],
        "# CN and global 2010-2022, adjusted binomials. Omitted rows have CN=0 and world>0.",
        "# class_id (1-based)\tscientific_name\tCN\tworld",
    ]
    for idx, entry in enumerate(database, start=1):
        if entry["class_id"] != idx:
            raise ValueError("物种库类别索引不连续")
        name = entry["scientific_name"]
        count = counts[name]
        if count >= 100:
            lines.append(f"{idx}\t{name}\t{4 if count >= 1000 else 2}")
        if world is not None:
            if count > world[name]:
                raise ValueError(f"国内计数大于全球计数 {name}")
            if count or not world[name]:
                rerank.append(f"{idx}\t{name}\t{count}\t{world[name]}")
    args.output.write_text("\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    if world is not None:
        args.rerank_output.write_text("\n".join(rerank) + "\n", encoding="utf-8", newline="\n")


if __name__ == "__main__":
    main()
