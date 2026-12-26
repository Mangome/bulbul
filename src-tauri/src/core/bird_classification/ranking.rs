//! 国内模式只在地域加权后的五个候选之间作二次选择。检测复核和跨帧平均仍使用原始视觉概率。
use super::{Region, SPECIES_CONFIDENCE_THRESHOLD};
use crate::core::geo_filter::{self, SpeciesWeight};
use std::sync::LazyLock;

const COUNTS: &str = include_str!("../../../resources/models/china_species_rerank.tsv");
const CLASSES: usize = 10_964;
const TOP_K: usize = 5;
const HIGH_CONFIDENCE: f32 = 0.85;
const MAURUS: usize = 9090;
const STEJNEGERI: usize = 9091;
const STONECHAT_COUNTS: &str = include_str!("../../../resources/models/china_stonechat_counts.tsv");
type Candidate = (usize, f32);

/// 缺省行表示全球有记录但国内未收录。国内有记录和学名在全球快照缺失时均有更高的保底值。
static CHINA_FACTORS: LazyLock<Vec<f32>> = LazyLock::new(|| {
    let mut factors = vec![0.10; CLASSES];
    for line in COUNTS.lines().filter(|s| !s.starts_with('#')) {
        let mut fields = line.split('\t');
        let id: usize = fields.next().unwrap().parse().unwrap();
        let china: u32 = fields.nth(1).unwrap().parse().unwrap();
        let world: u32 = fields.next().unwrap().parse().unwrap();
        factors[id - 1] = factor(china, world);
    }
    factors
});

fn factor(china: u32, world: u32) -> f32 {
    // 平滑小样本，国内占比达到 10% 后不再增加。两个有国内记录的候选相对倍率最多 2.5。
    (10.0 * (china as f32 + 2.0) / (world as f32 + 1000.0))
        .sqrt()
        .clamp(0.4, 1.0)
}

#[derive(Default)]
pub struct SpeciesRanking {
    weights: Vec<SpeciesWeight>,
    china: bool,
    stonechat_prior: Option<(usize, f32)>,
}

impl SpeciesRanking {
    pub fn new(local_species: &[u16], china: bool) -> Self {
        Self {
            weights: geo_filter::species_weights(local_species, china),
            china,
            stonechat_prior: None,
        }
    }

    /// 现有网格未覆盖这两种石䳭。只认用户所选省份的完整边界，不推测任意选区的归属。
    pub fn with_region(mut self, region: Option<Region>) -> Self {
        self.stonechat_prior = region.filter(|_| self.china).and_then(stonechat_prior);
        self
    }

    pub(super) fn candidates(&self, probs: &[f32]) -> Vec<Candidate> {
        let mut top = self.initial(probs);
        if self.china && probs.len() == CLASSES {
            rerank(&mut top, &CHINA_FACTORS);
        }
        top
    }

    pub(super) fn initial(&self, probs: &[f32]) -> Vec<Candidate> {
        let mut adjusted;
        let scores = if self.weights.is_empty() {
            probs
        } else {
            adjusted = probs.to_vec();
            geo_filter::apply_geo_filter(&mut adjusted, &self.weights);
            &adjusted
        };
        top_five(scores)
    }
}

fn stonechat_prior(region: Region) -> Option<(usize, f32)> {
    for line in STONECHAT_COUNTS.lines().filter(|s| !s.starts_with('#')) {
        let mut fields = line.split('\t').skip(1);
        let mut coordinate = || fields.next()?.parse::<f64>().ok();
        let bounds = (coordinate()?, coordinate()?, coordinate()?, coordinate()?);
        if bounds != region {
            continue;
        }
        let a = fields.next()?.parse::<u32>().ok()?;
        let b = fields.next()?.parse::<u32>().ok()?;
        // 观测次数受拍摄地点影响。小样本或两种共存且数量接近时保留原判。
        let ratio = (a.max(b) + 2) as f32 / (a.min(b) + 2) as f32;
        if a + b < 20 || ratio < 4.0 {
            return None;
        }
        let favored = if a > b { MAURUS } else { STEJNEGERI };
        return Some((favored, ratio.sqrt().min(4.0)));
    }
    None
}

/// 倒序扫描，分数相同保留较大的类别索引，与原 max_by 一致。只分配五个候选。
fn top_five(scores: &[f32]) -> Vec<Candidate> {
    let mut top: Vec<Candidate> = Vec::with_capacity(TOP_K);
    for (id, &score) in scores.iter().enumerate().rev() {
        if top.len() == TOP_K {
            if score <= top[TOP_K - 1].1 {
                continue;
            }
            top.pop();
        }
        let pos = top.partition_point(|&(_, p)| p >= score);
        top.insert(pos, (id, score));
    }
    top
}

// 只保存候选的紧裁剪分数，避免每帧再保留一份完整的 10,964 维向量。
#[derive(Debug, Clone, PartialEq)]
pub(super) struct TightCrop([Candidate; TOP_K]);

impl TightCrop {
    pub(super) fn capture(top: &[Candidate], tight: &[f32]) -> Option<Self> {
        if top.len() != TOP_K || tight.len() != CLASSES {
            return None;
        }
        Some(Self(std::array::from_fn(|i| {
            let id = top[i].0;
            (id, tight[id])
        })))
    }

    pub(super) fn score(&self, id: usize) -> Option<f32> {
        self.0.iter().find(|v| v.0 == id).map(|v| v.1)
    }
}

// 随包模型索引从 0 开始。下方测试按物种库逐项核对，包括分散在末尾的类别。
fn review_genus(id: usize) -> Option<&'static str> {
    match id {
        6355..=6369 => Some("Pericrocotus"),
        7498..=7574 | 10891 | 10938..=10939 => Some("Phylloscopus"),
        8236..=8257 | 8259..=8328 | 10892..=10902 | 10923..=10924 => Some("Zosterops"),
        9085..=9099 => Some("Saxicola"),
        _ => None,
    }
}

/// 独立参考照片中，两种绣眼鸟的原始对数比中位数都偏向灰腹绣眼鸟。
/// 仅在这两个类别直接竞争时做对称校正。来源与复测见 docs/bird-visual-review.md。
fn pair_offset(first: usize, other: usize) -> f32 {
    const PALPEBROSUS: usize = 8247;
    const SIMPLEX: usize = 10892;
    const OFFSET: f32 = 2.310795;
    match (first, other) {
        (PALPEBROSUS, SIMPLEX) => OFFSET,
        (SIMPLEX, PALPEBROSUS) => -OFFSET,
        _ => 0.0,
    }
}

impl SpeciesRanking {
    /// 先比较紧裁剪与双裁剪均值，再按选区复核直接竞争的石䳭。
    pub(super) fn review(
        &self,
        top: &mut [Candidate],
        raw: &[f32],
        tight: impl Fn(usize) -> Option<f32>,
    ) {
        if !self.china || raw.len() != CLASSES || !eligible(top) {
            return;
        }
        Self::review_tight_crop(top, raw, tight);
        // 只比较复核后的前两名。省级证据不写回原始概率，连拍融合时从均值独立计算。
        if let Some((favored, factor)) = self.stonechat_prior {
            if matches!(
                (top[0].0, top[1].0),
                (MAURUS, STEJNEGERI) | (STEJNEGERI, MAURUS)
            ) && top[1].0 == favored
            {
                let mut adjusted = [(0, 0.0); TOP_K];
                adjusted.copy_from_slice(top);
                adjusted[1].1 *= factor;
                apply_if_winner_changes(top, adjusted);
            }
        }
    }

    fn review_tight_crop(top: &mut [Candidate], raw: &[f32], tight: impl Fn(usize) -> Option<f32>) {
        let first = top[0].0;
        let Some(genus) = review_genus(first) else {
            return;
        };
        let change = |id: usize| {
            let close = tight(id)?;
            let mean = raw[id];
            if close > 0.0 && mean > 0.0 && close.is_finite() && mean.is_finite() {
                Some(close.ln() - mean.ln())
            } else {
                None
            }
        };
        let Some(reference) = change(first) else {
            return;
        };
        let mut adjusted = [(0, 0.0); TOP_K];
        adjusted.copy_from_slice(top);
        for (id, score) in &mut adjusted[1..] {
            if review_genus(*id) != Some(genus) {
                continue;
            }
            let Some(candidate) = change(*id) else {
                continue;
            };
            let delta = 0.5 * (candidate - reference) + pair_offset(first, *id);
            *score *= delta.exp().clamp(1.0 / 12.0, 12.0);
        }
        apply_if_winner_changes(top, adjusted);
    }
}

fn eligible(top: &[Candidate]) -> bool {
    top.len() == TOP_K && (SPECIES_CONFIDENCE_THRESHOLD..HIGH_CONFIDENCE).contains(&top[0].1)
}

fn rerank(top: &mut [Candidate], factors: &[f32]) {
    if !eligible(top) {
        return;
    }
    let mut adjusted = [(0, 0.0); TOP_K];
    for (dst, &(id, score)) in adjusted.iter_mut().zip(top.iter()) {
        *dst = (id, score * factors[id]);
    }
    apply_if_winner_changes(top, adjusted);
}

fn apply_if_winner_changes(top: &mut [Candidate], mut adjusted: [Candidate; TOP_K]) {
    // 稳定排序。打平、首选没变时，连同原置信度一起保留。
    adjusted.sort_by(|a, b| b.1.total_cmp(&a.1));
    if adjusted[0].0 == top[0].0 {
        return;
    }

    // 只重新分配前五总分。必要时向均值收缩，最高分不超过原首选，最低分不低于原第五名。
    let total: f32 = top.iter().map(|v| v.1).sum();
    let scale = total / adjusted.iter().map(|v| v.1).sum::<f32>();
    let mean = total / TOP_K as f32;
    let max = top[0].1;
    let min = top[TOP_K - 1].1;
    let mut blend = 1.0_f32;
    if adjusted[0].1 * scale > max {
        blend = (max - mean) / (adjusted[0].1 * scale - mean);
    }
    if adjusted[TOP_K - 1].1 * scale < min {
        blend = blend.min((mean - min) / (mean - adjusted[TOP_K - 1].1 * scale));
    }
    for (_, score) in &mut adjusted {
        *score = (mean + blend * (*score * scale - mean)).clamp(min, max);
    }
    if adjusted[0].1 >= SPECIES_CONFIDENCE_THRESHOLD && adjusted[0].1 > adjusted[1].1 {
        top.copy_from_slice(&adjusted);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::bird_classification::SpeciesEntry;
    use std::collections::HashSet;

    #[test]
    fn stonechat_snapshot_matches_model_and_national_totals() {
        let db: Vec<SpeciesEntry> = serde_json::from_str(include_str!(
            "../../../resources/models/species_database.json"
        ))
        .unwrap();
        assert_eq!(db[MAURUS].scientific_name, "Saxicola maurus");
        assert_eq!(db[STEJNEGERI].scientific_name, "Saxicola stejnegeri");
        let mut regions = HashSet::new();
        let mut totals = [0, 0];
        for line in STONECHAT_COUNTS.lines().filter(|s| !s.starts_with('#')) {
            let fields: Vec<_> = line.split('\t').collect();
            assert_eq!(fields.len(), 7);
            assert!(regions.insert(fields[1..5].to_vec()));
            for i in 0..2 {
                totals[i] += fields[5 + i].parse::<u32>().unwrap();
            }
        }
        assert_eq!(regions.len(), 31);
        assert_eq!(totals, [899, 5537]);
    }

    #[test]
    fn stonechat_review_requires_an_explicit_well_supported_province_and_direct_competition() {
        let raw = vec![0.; CLASSES];
        let guangdong = Some((20.2, 25.5, 109.7, 117.3));
        let xinjiang = Some((34.3, 49.2, 73.5, 96.4));
        let review = |mut top: [Candidate; 5], china, region| {
            SpeciesRanking::new(&[], china)
                .with_region(region)
                .review(&mut top, &raw, |_| None);
            top
        };
        let base = [
            (MAURUS, 0.48),
            (STEJNEGERI, 0.24),
            (6, 0.11),
            (7, 0.06),
            (8, 0.02),
        ];
        let revised = review(base, true, guangdong);
        assert_eq!(revised[0].0, STEJNEGERI);
        assert!(revised[0].1 <= base[0].1);
        assert!((revised.iter().map(|p| p.1).sum::<f32>() - 0.91).abs() < 1e-6);
        let mut reverse = base;
        reverse[0].0 = STEJNEGERI;
        reverse[1].0 = MAURUS;
        assert_eq!(review(reverse, true, xinjiang)[0].0, MAURUS);
        assert_eq!(review(base, false, guangdong), base);
        assert_eq!(review(base, true, None), base);
        assert_eq!(review(base, true, xinjiang), base);
        assert_eq!(review(base, true, Some((20.2, 25.5, 109.7, 117.0))), base);
        assert_eq!(review(base, true, Some((28.2, 32.2, 105.3, 110.2))), base);
        let mut third = base;
        third[1].0 = 6;
        third[2] = (STEJNEGERI, 0.16);
        assert_eq!(review(third, true, guangdong), third);
        for (a, b) in [(0.09, 0.08), (0.85, 0.12), (0.64, 0.16), (0.7, 0.12)] {
            let top = [
                (MAURUS, a),
                (STEJNEGERI, b),
                (6, 0.01),
                (7, 0.01),
                (8, 0.01),
            ];
            assert_eq!(review(top, true, guangdong), top);
        }
    }

    #[test]
    fn review_groups_and_pair_calibration_match_the_model() {
        let db: Vec<SpeciesEntry> = serde_json::from_str(include_str!(
            "../../../resources/models/species_database.json"
        ))
        .unwrap();
        for (i, entry) in db.iter().enumerate() {
            let genus = entry.scientific_name.split_whitespace().next().unwrap();
            let supported =
                ["Saxicola", "Zosterops", "Phylloscopus", "Pericrocotus"].contains(&genus);
            assert_eq!(review_genus(i), supported.then_some(genus));
        }
        assert_eq!(db[8247].scientific_name, "Zosterops palpebrosus");
        assert_eq!(db[10892].scientific_name, "Zosterops simplex");
        let mut values = [Vec::new(), Vec::new()];
        let mut seen = HashSet::new();
        for line in include_str!("../../../resources/models/white_eye_calibration.tsv")
            .lines()
            .filter(|l| !l.starts_with('#'))
        {
            let fields: Vec<_> = line.split('\t').collect();
            assert_eq!(fields.len(), 7);
            assert!(seen.insert(fields[3]));
            let group = match fields[0] {
                "Zosterops palpebrosus" => 0,
                "Zosterops simplex" => 1,
                _ => panic!("绣眼鸟参考学名错误"),
            };
            let log_ratio =
                (fields[1].parse::<f64>().unwrap() + fields[2].parse::<f64>().unwrap()) / 2.;
            values[group].push(log_ratio);
        }
        assert_eq!([values[0].len(), values[1].len()], [38, 34]);
        let [a, b] = values.map(|mut v| {
            v.sort_by(f64::total_cmp);
            (v[(v.len() - 1) / 2] + v[v.len() / 2]) / 2.
        });
        assert!(a > b && b > 0.);
        assert!((pair_offset(8247, 10892) as f64 - (a + b) / 2.).abs() < 1e-6);
        assert_eq!(pair_offset(10892, 8247), -pair_offset(8247, 10892));
        assert_eq!(pair_offset(8244, 10892), 0.);
    }

    #[test]
    fn review_uses_only_same_genus_tight_scores_by_id() {
        let ranking = SpeciesRanking::new(&[], true);
        let mut raw = vec![0.; CLASSES];
        let baseline = vec![
            (6364, 0.43),
            (6365, 0.32),
            (8247, 0.16),
            (4, 0.04),
            (8, 0.02),
        ];
        for &(i, p) in &baseline {
            raw[i] = p;
        }
        let mut tight = raw.clone();
        tight[6364] = 0.08;
        tight[6365] = 0.55;
        tight[8247] = 0.30;
        let mut reversed = baseline.clone();
        reversed.reverse();
        let evidence = TightCrop::capture(&reversed, &tight).unwrap();
        assert_eq!(evidence.score(500), None);
        let mut ranked = baseline.clone();
        ranking.review(&mut ranked, &raw, |id| evidence.score(id));
        assert_eq!(ranked[0].0, 6365);
        assert!(ranked[0].1 <= baseline[0].1);
        assert!((ranked.iter().map(|a| a.1).sum::<f32>() - 0.97).abs() < 1e-6);
        for mode in [
            SpeciesRanking::default(),
            SpeciesRanking::new(&[6364], false),
        ] {
            let mut kept = baseline.clone();
            mode.review(&mut kept, &raw, |id| evidence.score(id));
            assert_eq!(kept, baseline);
        }
        for missing in [None, Some(0.0), Some(f32::NAN)] {
            let mut kept = baseline.clone();
            ranking.review(&mut kept, &raw, |id| {
                if id == 6365 {
                    missing
                } else {
                    evidence.score(id)
                }
            });
            assert_eq!(kept, baseline);
        }
    }

    #[test]
    fn white_eye_review_cannot_flip_without_crops_or_outside_confidence_range() {
        let ranking = SpeciesRanking::new(&[], true);
        for first in [0.09, 0.68, 0.85] {
            let baseline = vec![
                (8247, first),
                (10892, 0.08),
                (8244, 0.06),
                (7, 0.05),
                (9, 0.04),
            ];
            let mut raw = vec![0.; CLASSES];
            for &(i, p) in &baseline {
                raw[i] = p;
            }
            let mut ranked = baseline.clone();
            ranking.review(&mut ranked, &raw, |_| None);
            assert_eq!(ranked, baseline);
            ranking.review(&mut ranked, &raw, |id| Some(raw[id]));
            if first == 0.68 {
                assert_eq!(ranked[0].0, 10892);
            } else {
                assert_eq!(ranked, baseline);
            }
        }
    }

    #[test]
    fn counts_match_model_class_ids_and_names() {
        let db: Vec<SpeciesEntry> = serde_json::from_str(include_str!(
            "../../../resources/models/species_database.json"
        ))
        .unwrap();
        assert_eq!(db.len(), CLASSES);
        let mut seen = HashSet::new();
        for row in COUNTS.lines().filter(|line| !line.starts_with('#')) {
            let parts = row.split('\t').collect::<Vec<_>>();
            assert_eq!(parts.len(), 4);
            let id: usize = parts[0].parse().unwrap();
            assert!(seen.insert(id));
            assert_eq!(db[id - 1].class_id, id);
            assert_eq!(db[id - 1].scientific_name, parts[1]);
            let cn: u32 = parts[2].parse().unwrap();
            let world: u32 = parts[3].parse().unwrap();
            assert!(cn <= world && (cn > 0 || world == 0));
            assert_eq!(CHINA_FACTORS[id - 1], factor(cn, world));
        }
        assert_eq!(seen.len(), 2340);
        assert_eq!(factor(0, 0), 0.4);
        assert_eq!(factor(1, 2_000_000), 0.4);
        assert_eq!(factor(1_000, 2_000), 1.0);
    }

    #[test]
    fn regional_weights_are_applied_once_and_ties_keep_larger_ids() {
        let raw = [0.25, 0.1, 0.25, 0.05, 0.2, 0.15];
        let global = SpeciesRanking::default();
        let regional = SpeciesRanking::new(&[5], false);
        assert_eq!(global.candidates(&raw)[0].0, 2);
        let ranked = regional.candidates(&raw);
        assert_eq!(ranked.len(), TOP_K);
        assert_eq!(ranked[0].0, 5);
        assert!((ranked[0].1 - 0.30 / 1.15).abs() < 1e-6);
        assert!(ranked.iter().all(|&(id, _)| id != 3));
        assert_eq!(top_five(&[0.1, 0.9]), vec![(1, 0.9), (0, 0.1)]);
        assert!(top_five(&[]).is_empty());
        assert_eq!(top_five(&[0.1; 7])[4].0, 2);
    }

    #[test]
    fn rerank_preserves_membership_mass_and_confidence_bounds() {
        let mut top = top_five(&[0.38, 0.25, 0.16, 0.10, 0.07, 0.04]);
        let original = top.clone();
        rerank(&mut top, &[0.1, 0.1, 0.1, 0.1, 1., 1.]);
        assert_eq!(top[0].0, 4);
        assert!(top
            .iter()
            .all(|&(id, p)| id < 5 && (0.07..=0.38).contains(&p)));
        assert!(top.windows(2).all(|pair| pair[0].1 >= pair[1].1));
        assert!((top.iter().map(|a| a.1).sum::<f32>() - 0.96).abs() < 1e-6);
        for first in [0.09, 0.85, 0.95] {
            let mut untouched = top_five(&[first, 0.09, 0.02, 0.01, 0.005]);
            let before = untouched.clone();
            rerank(&mut untouched, &[0.1, 1., 1., 1., 1.]);
            assert_eq!(untouched, before);
        }
        let mut unchanged = original.clone();
        rerank(&mut unchanged, &[1., 0.8, 0.7, 0.6, 0.5]);
        assert_eq!(unchanged, original);
    }

    #[test]
    fn only_china_reranks_and_visual_input_stays_intact() {
        let unknown = CHINA_FACTORS.iter().position(|&f| f == 0.1).unwrap();
        let known = CHINA_FACTORS.iter().position(|&f| f == 1.).unwrap();
        let mut raw = vec![0.0; CLASSES];
        raw[unknown] = 0.82;
        raw[known] = 0.18;
        let before = raw.clone();
        assert_eq!(
            SpeciesRanking::new(&[], false).candidates(&raw)[0].0,
            unknown
        );
        assert_eq!(
            SpeciesRanking::new(&[known as u16], false).candidates(&raw)[0].0,
            unknown
        );
        assert_eq!(SpeciesRanking::new(&[], true).candidates(&raw)[0].0, known);
        assert_eq!(
            SpeciesRanking::new(&[unknown as u16], true).candidates(&raw)[0].0,
            known
        );
        assert_eq!(raw, before);
    }
}
