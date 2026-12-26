//! 使用与选片相同的单帧排序，报告不截断低于界面显示门槛的候选。
use super::*;
use crate::core::raw_processor;
use std::io::{BufWriter, Write};

/// 输入为 [相对路径, 学名]，可追加省份边界 [南, 北, 西, 东]。空学名代表非鸟对照。
#[tokio::test]
#[ignore = "需要设置 BULBUL_BIRD_EVAL 指向本地标注清单"]
async fn evaluate_bird_species() {
    let manifest = PathBuf::from(std::env::var_os("BULBUL_BIRD_EVAL").unwrap());
    #[derive(Deserialize)]
    struct Sample(PathBuf, String, #[serde(default)] Option<Region>);
    let samples: Vec<Sample> = serde_json::from_slice(&std::fs::read(&manifest).unwrap()).unwrap();
    assert!(!samples.is_empty());
    let db: Vec<SpeciesEntry> =
        serde_json::from_slice(&std::fs::read("resources/models/species_database.json").unwrap())
            .unwrap();
    let temp = tempfile::tempdir().unwrap();
    crate::utils::cache::ensure_cache_dirs(temp.path())
        .await
        .unwrap();
    let china = std::env::var("BULBUL_BIRD_REGION").as_deref() == Ok("CN");
    let national = SpeciesRanking::new(&[], china);
    let mut output = std::env::var_os("BULBUL_BIRD_REPORT")
        .map(|path| BufWriter::new(std::fs::File::create_new(path).expect("结果路径必须是新文件")));
    let (mut birds, mut detected, mut recovered, mut high, mut high_correct) = (0, 0, 0, 0, 0);
    let (mut controls, mut control_boxes, mut control_recovered) = (0, 0, 0);
    let mut ranks = [0usize; 5];
    let cancelled = AtomicBool::new(false);
    for Sample(path, species, bounds) in &samples {
        let local = bounds.filter(|_| china).map(|(s, n, w, e)| {
            crate::core::geo_filter::query_local_species_in_bbox(
                s,
                n,
                w,
                e,
                Path::new("resources/models/species_grid_1deg.json.gz"),
            )
            .expect("省级复测需要有效的地域网格")
        });
        let province = local
            .as_ref()
            .map(|ids| SpeciesRanking::new(ids, true).with_region(*bounds));
        let ranking = province.as_ref().unwrap_or(&national);
        let expected = (!species.is_empty()).then(|| {
            db.iter()
                .position(|d| &d.scientific_name == species)
                .unwrap_or_else(|| panic!("物种库没有学名 {species}"))
        });
        let source = manifest.parent().unwrap().join(path);
        let image = raw_processor::process_single_image(&source, temp.path())
            .await
            .unwrap();
        let mut frame = ClassifiedFrame::default();
        let tiled = frame
            .detect_and_classify(
                Path::new(&image.medium_path),
                None,
                None,
                None,
                ranking,
                &cancelled,
            )
            .unwrap();
        let scores = frame.probabilities.first().and_then(Option::as_ref);
        let regional = scores
            .map(|p| ranking.candidates(&p.raw))
            .unwrap_or_default();
        let mut ranked = regional.clone();
        if let Some(p) = scores {
            ranking.review(&mut ranked, &p.raw, |id| p.close_score(id));
        }
        if let Some(id) = expected {
            birds += 1;
            detected += usize::from(!ranked.is_empty());
            recovered += usize::from(tiled);
            if let Some(rank) = ranked.iter().position(|&(i, _)| i == id) {
                ranks[rank] += 1;
            }
            if let Some(&(i, score)) = ranked.first() {
                if score >= 0.85 {
                    high += 1;
                    high_correct += usize::from(i == id);
                }
            }
        } else {
            controls += 1;
            control_boxes += usize::from(!ranked.is_empty());
            control_recovered += usize::from(tiled);
        }
        if let Some(writer) = &mut output {
            let before_province = local.as_ref().map(|ids| {
                let previous = SpeciesRanking::new(ids, true);
                let mut top = regional.clone();
                if let Some(p) = scores {
                    previous.review(&mut top, &p.raw, |id| p.close_score(id));
                }
                top.into_iter()
                    .map(|(i, p)| (&db[i].scientific_name, p))
                    .collect::<Vec<_>>()
            });
            let predictions: Vec<_> = ranked
                .iter()
                .map(|&(i, p)| (&db[i].scientific_name, p))
                .collect();
            let before_review: Vec<_> = regional
                .into_iter()
                .map(|(i, p)| (&db[i].scientific_name, p))
                .collect();
            let baseline: Vec<_> = scores
                .map(|probs| ranking.initial(&probs.raw))
                .unwrap_or_default()
                .into_iter()
                .map(|(i, p)| (&db[i].scientific_name, p))
                .collect();
            let row = serde_json::json!({
                "path": path, "expected": species, "tiled": tiled,
                "beforeProvince": before_province,
                "bbox": frame.bboxes.first(), "top5": predictions, "before": baseline, "beforeReview": before_review,
            });
            writeln!(writer, "{row}").unwrap();
        }
    }
    if let Some(mut writer) = output {
        writer.flush().unwrap();
    }
    println!(
        "鸟图 {birds}，检出 {detected}，其中补检 {recovered}，首选正确 {}，Top-5 命中 {}，各名次 {:?}，高置信正确 {high_correct}/{high}",
        ranks[0], ranks.iter().sum::<usize>(), ranks,
    );
    println!("对照 {controls}，出框 {control_boxes}，其中补检 {control_recovered}");
}

/// 按同一个确认框的原始视觉概率比较前后排序。输入为 [相对路径, 可选地域边界]，
/// 概率按数据库类别顺序保存为小端 f32。未确认的照片由汇总端计入分母。
#[test]
#[ignore = "需要本地视觉概率清单 BULBUL_BIRD_SCORES 和新的输出文件 BULBUL_BIRD_REPORT"]
fn replay_bird_rankings() {
    use crate::core::geo_filter;
    use std::collections::HashMap;
    let manifest = PathBuf::from(std::env::var_os("BULBUL_BIRD_SCORES").unwrap());
    let samples: Vec<(PathBuf, Option<Region>)> =
        serde_json::from_slice(&std::fs::read(&manifest).unwrap()).unwrap();
    let mut out = BufWriter::new(
        std::fs::File::create_new(std::env::var_os("BULBUL_BIRD_REPORT").unwrap()).unwrap(),
    );
    let grid = Path::new("resources/models/species_grid_1deg.json.gz");
    let national = SpeciesRanking::new(&[], true);
    let mut regions = HashMap::new();
    for (path, bounds) in samples {
        let bytes = std::fs::read(manifest.parent().unwrap().join(&path)).unwrap();
        assert_eq!(bytes.len(), 10_964 * 4);
        let probs: Vec<_> = bytes
            .chunks_exact(4)
            .map(|four| f32::from_le_bytes(four.try_into().unwrap()))
            .collect();
        assert!(probs.iter().all(|p| p.is_finite() && *p >= 0.0));
        let compare = |ranking: &SpeciesRanking| {
            let before = ranking.initial(&probs);
            let after = ranking.candidates(&probs);
            assert!(before
                .iter()
                .all(|(id, _)| after.iter().any(|(i, _)| i == id)));
            assert!(after[0].1 <= before[0].1);
            assert_eq!(
                after[0].1 >= SPECIES_CONFIDENCE_THRESHOLD,
                before[0].1 >= SPECIES_CONFIDENCE_THRESHOLD
            );
            if before[0].1 >= 0.85 {
                assert_eq!(after, before);
            }
            (before, after)
        };
        let province = bounds.map(|(s, n, w, e)| {
            let key = [s, n, w, e].map(f64::to_bits);
            let ranking = regions.entry(key).or_insert_with(|| {
                let local = geo_filter::query_local_species_in_bbox(s, n, w, e, grid).unwrap();
                SpeciesRanking::new(&local, true)
            });
            compare(ranking)
        });
        let row = serde_json::json!({"path":path,"china":compare(&national),"province":province});
        writeln!(out, "{row}").unwrap();
    }
    out.flush().unwrap();
}
