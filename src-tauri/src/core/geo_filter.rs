use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::Path;

use flate2::read::GzDecoder;
use lazy_static::lazy_static;
use log::warn;
use std::sync::{Arc, Mutex};

type SpeciesGrid = HashMap<String, Vec<u16>>;

lazy_static! {
    static ref GRID_DATA: Mutex<Option<(std::path::PathBuf, Arc<SpeciesGrid>)>> = Mutex::new(None);
}

/// 从 gzip 压缩的 JSON 文件加载网格数据
pub fn load_grid_data(grid_path: &Path) -> Result<HashMap<String, Vec<u16>>, String> {
    let file = std::fs::File::open(grid_path)
        .map_err(|e| format!("无法打开网格数据文件 {:?}: {}", grid_path, e))?;

    let mut decoder = GzDecoder::new(file);
    let mut json_str = String::new();
    decoder
        .read_to_string(&mut json_str)
        .map_err(|e| format!("解压网格数据失败: {}", e))?;

    let grid: HashMap<String, Vec<u16>> =
        serde_json::from_str(&json_str).map_err(|e| format!("解析网格数据 JSON 失败: {}", e))?;

    Ok(grid)
}

/// 查询时共享只读网格，避免每张照片复制整个分布数据库。
fn ensure_grid_loaded(grid_path: &Path) -> Option<Arc<SpeciesGrid>> {
    let mut cache = GRID_DATA.lock().ok()?;
    if let Some((path, grid)) = cache.as_ref() {
        if path == grid_path {
            return Some(Arc::clone(grid));
        }
    }
    let grid = Arc::new(load_grid_data(grid_path).map_err(|e| warn!("{}", e)).ok()?);
    *cache = Some((grid_path.to_owned(), Arc::clone(&grid)));
    Some(grid)
}

/// 根据 GPS 坐标查询当地可能出现的物种 cls 索引列表
///
/// # 参数
/// - `lat`: 纬度（十进制度数，正值北半球，负值南半球）
/// - `lng`: 经度（十进制度数，正值东半球，负值西半球）
/// - `grid_path`: 网格数据文件路径
///
/// # 返回
/// - `Some(Vec<u16>)`: 该位置的物种 cls 索引列表
/// - `None`: 该位置无网格数据或加载失败
///
/// 单个网格查询。
#[allow(dead_code)]
pub fn query_local_species(lat: f64, lng: f64, grid_path: &Path) -> Option<Vec<u16>> {
    let grid = ensure_grid_loaded(grid_path)?;

    // 将经纬度转为网格 key（floor 取整度数）
    let lat_idx = lat.floor() as i32;
    let lng_idx = lng.floor() as i32;
    let key = format!("{},{}", lat_idx, lng_idx);

    grid.get(&key).cloned()
}

/// 根据经纬度边界框查询所有 1° 网格单元的物种并集
///
/// 遍历边界框内所有网格 key（lat 从 floor(min_lat) 到 floor(max_lat)，
/// lng 从 floor(min_lng) 到 floor(max_lng)），将每个网格的物种 cls 列表合并为去重并集。
///
/// # 参数
/// - `min_lat`: 最小纬度
/// - `max_lat`: 最大纬度
/// - `min_lng`: 最小经度
/// - `max_lng`: 最大经度
/// - `grid_path`: 网格数据文件路径
///
/// # 返回
/// - `Some(Vec<u16>)`: 边界框内所有网格的物种去重并集
/// - `None`: 空边界框（全为 0）、无网格数据或加载失败
pub fn query_local_species_in_bbox(
    min_lat: f64,
    max_lat: f64,
    min_lng: f64,
    max_lng: f64,
    grid_path: &Path,
) -> Option<Vec<u16>> {
    // 空边界框：全为 0 表示不应用地理过滤
    if min_lat == 0.0 && max_lat == 0.0 && min_lng == 0.0 && max_lng == 0.0 {
        return None;
    }

    let grid = ensure_grid_loaded(grid_path)?;

    let lat_start = min_lat.floor() as i32;
    let lat_end = max_lat.floor() as i32;
    let lng_start = min_lng.floor() as i32;
    let lng_end = max_lng.floor() as i32;

    let mut species_set: HashSet<u16> = HashSet::new();

    for lat_idx in lat_start..=lat_end {
        for lng_idx in lng_start..=lng_end {
            let key = format!("{},{}", lat_idx, lng_idx);
            if let Some(species) = grid.get(&key) {
                for &cls in species {
                    species_set.insert(cls);
                }
            }
        }
    }

    if species_set.is_empty() {
        None
    } else {
        let mut result: Vec<u16> = species_set.into_iter().collect();
        result.sort_unstable();
        Some(result)
    }
}

pub type SpeciesWeight = (u16, f32);

const CHINA_WEIGHTS: &str = include_str!("../../resources/models/china_species_weights.tsv");

/// 目录级预计算。全国档位和省级网格各贡献一次乘数，未收录的物种保留视觉概率。
pub fn species_weights(local_species: &[u16], china_prior: bool) -> Vec<SpeciesWeight> {
    let mut weights = Vec::new();
    if china_prior {
        weights.extend(CHINA_WEIGHTS.lines().filter_map(|line| {
            if line.starts_with('#') {
                return None;
            }
            let (id, rest) = line.split_once('\t')?;
            let (_, weight) = rest.split_once('\t')?;
            let idx = id.parse::<u16>().ok()?.checked_sub(1)?;
            match weight {
                "2" => Some((idx, 2.0)),
                "4" => Some((idx, 4.0)),
                _ => None,
            }
        }));
    }
    weights.extend(local_species.iter().map(|&idx| (idx, 2.0)));
    weights
}

pub fn apply_geo_filter(probs: &mut [f32], weights: &[SpeciesWeight]) {
    if weights.is_empty() {
        return;
    }
    for &(idx, weight) in weights {
        if let Some(prob) = probs.get_mut(idx as usize) {
            *prob *= weight;
        }
    }
    let sum: f32 = probs.iter().sum();
    if sum > 0.0 {
        for prob in probs {
            *prob /= sum;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    /// 创建一个最小的测试用 gzip JSON 网格数据
    fn create_test_grid() -> Vec<u8> {
        let grid: HashMap<String, Vec<u16>> = {
            let mut g = HashMap::new();
            g.insert("39,116".to_string(), vec![0, 5, 10, 100]);
            g.insert("-34,151".to_string(), vec![1, 2, 3]);
            g.insert("40,-74".to_string(), vec![50, 51, 52, 53]);
            g
        };
        let json = serde_json::to_string(&grid).unwrap();

        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(json.as_bytes()).unwrap();
        encoder.finish().unwrap()
    }

    #[test]
    fn test_query_local_species_beijing() {
        let grid_data = create_test_grid();
        let temp_dir = tempfile::tempdir().unwrap();
        let grid_path = temp_dir.path().join("test_grid.json.gz");
        std::fs::write(&grid_path, &grid_data).unwrap();

        // 清除全局缓存
        {
            let mut cache = GRID_DATA.lock().unwrap();
            *cache = None;
        }

        let result = query_local_species(39.9, 116.4, &grid_path);
        assert!(result.is_some());
        let species = result.unwrap();
        assert_eq!(species, vec![0, 5, 10, 100]);
    }

    #[test]
    fn test_query_local_species_negative_coords() {
        let grid_data = create_test_grid();
        let temp_dir = tempfile::tempdir().unwrap();
        let grid_path = temp_dir.path().join("test_grid.json.gz");
        std::fs::write(&grid_path, &grid_data).unwrap();

        // 清除全局缓存
        {
            let mut cache = GRID_DATA.lock().unwrap();
            *cache = None;
        }

        // 悉尼 (-33.9, 151.2) -> floor -> (-34, 151)
        let result = query_local_species(-33.9, 151.2, &grid_path);
        assert!(result.is_some());
        let species = result.unwrap();
        assert_eq!(species, vec![1, 2, 3]);
    }

    #[test]
    fn test_query_local_species_ocean() {
        let grid_data = create_test_grid();
        let temp_dir = tempfile::tempdir().unwrap();
        let grid_path = temp_dir.path().join("test_grid.json.gz");
        std::fs::write(&grid_path, &grid_data).unwrap();

        // 清除全局缓存
        {
            let mut cache = GRID_DATA.lock().unwrap();
            *cache = None;
        }

        // 海洋坐标（无数据）
        let result = query_local_species(0.0, 0.0, &grid_path);
        assert!(result.is_none());
    }

    #[test]
    fn test_query_local_species_boundary() {
        let grid_data = create_test_grid();
        let temp_dir = tempfile::tempdir().unwrap();
        let grid_path = temp_dir.path().join("test_grid.json.gz");
        std::fs::write(&grid_path, &grid_data).unwrap();

        // 清除全局缓存
        {
            let mut cache = GRID_DATA.lock().unwrap();
            *cache = None;
        }

        // 边界值：恰好整数度 (40.0, -74.0) -> floor(40.0) = 40
        let result = query_local_species(40.0, -74.0, &grid_path);
        assert!(result.is_some());
        let species = result.unwrap();
        assert_eq!(species, vec![50, 51, 52, 53]);
    }

    #[test]
    fn china_weights_match_bundled_model_and_do_not_mask_other_species() {
        let db: Vec<serde_json::Value> =
            serde_json::from_str(include_str!("../../resources/models/species_database.json"))
                .unwrap();
        let mut seen = HashSet::new();
        let weights = species_weights(&[], true);
        assert_eq!(
            weights.len(),
            CHINA_WEIGHTS
                .lines()
                .filter(|s| !s.starts_with('#'))
                .count()
        );
        for (line, &(idx, weight)) in CHINA_WEIGHTS
            .lines()
            .filter(|s| !s.starts_with('#'))
            .zip(&weights)
        {
            assert!(seen.insert(idx));
            let entry = &db[idx as usize];
            assert_eq!(entry["class_id"], idx + 1);
            assert_eq!(entry["scientific_name"], line.split('\t').nth(1).unwrap());
            assert!(weight == 2.0 || weight == 4.0);
        }
        let sparrow = db
            .iter()
            .position(|s| s["scientific_name"] == "Passer montanus")
            .unwrap() as u16;
        assert!(weights.contains(&(sparrow, 4.0)));
        let mut probs = vec![1.0; db.len()];
        apply_geo_filter(&mut probs, &species_weights(&[sparrow], true));
        assert!(
            (probs[sparrow as usize] / probs.iter().copied().reduce(f32::min).unwrap() - 8.0).abs()
                < 1e-5
        );
        assert!(species_weights(&[], false).is_empty());
    }

    #[test]
    fn test_apply_geo_filter_normal() {
        let mut probs = [0.4, 0.3, 0.3];
        apply_geo_filter(&mut probs, &species_weights(&[1, 2], false));
        assert!(probs[1] > probs[0]);
        assert!(probs[0] > 0.0);
        assert_eq!(probs[1], probs[2]);
        assert!((probs.iter().sum::<f32>() - 1.0).abs() < 1e-6);
    }

    #[test]
    fn test_apply_geo_filter_empty_species() {
        let mut probs = vec![0.3, 0.3, 0.4];
        let local_species: Vec<u16> = vec![];

        apply_geo_filter(&mut probs, &species_weights(&local_species, false));

        // 不应修改
        assert!((probs[0] - 0.3).abs() < 1e-6);
        assert!((probs[1] - 0.3).abs() < 1e-6);
        assert!((probs[2] - 0.4).abs() < 1e-6);
    }

    #[test]
    fn test_apply_geo_filter_all_masked() {
        // 所有非零概率对应的 cls 均不在 local_species 中
        let mut probs = vec![0.3, 0.3, 0.4];
        let local_species: Vec<u16> = vec![10, 11, 12]; // 这些 cls 超出范围

        apply_geo_filter(&mut probs, &species_weights(&local_species, false));

        // 应保留原结果
        assert!((probs[0] - 0.3).abs() < 1e-6);
        assert!((probs[1] - 0.3).abs() < 1e-6);
        assert!((probs[2] - 0.4).abs() < 1e-6);
    }

    #[test]
    fn tiny_local_probability_cannot_displace_a_strong_visual_match() {
        let mut probs = [0.98, 0.019, 0.001];
        apply_geo_filter(&mut probs, &species_weights(&[2], false));
        assert!(probs[0] > 0.95);
        assert!(probs[2] < 0.01);
    }

    #[test]
    fn test_load_grid_data_invalid_path() {
        let result = load_grid_data(Path::new("/nonexistent/path.json.gz"));
        assert!(result.is_err());
    }

    #[test]
    fn test_load_grid_data_invalid_gzip() {
        let temp_dir = tempfile::tempdir().unwrap();
        let grid_path = temp_dir.path().join("bad.json.gz");
        std::fs::write(&grid_path, b"not valid gzip data").unwrap();

        let result = load_grid_data(&grid_path);
        assert!(result.is_err());
    }

    // ─── query_local_species_in_bbox 测试 ─────────────

    /// 创建多网格测试数据，用于边界框查询
    fn create_multi_cell_test_grid() -> Vec<u8> {
        let grid: HashMap<String, Vec<u16>> = {
            let mut g = HashMap::new();
            // 北京区域：39,116 和 40,116 和 39,117 和 40,117
            g.insert("39,116".to_string(), vec![0, 5, 10]);
            g.insert("40,116".to_string(), vec![5, 15, 20]);
            g.insert("39,117".to_string(), vec![10, 25, 30]);
            g.insert("40,117".to_string(), vec![20, 35, 40]);
            // 远处区域
            g.insert("25,102".to_string(), vec![100, 200]);
            g
        };
        let json = serde_json::to_string(&grid).unwrap();

        let mut encoder = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
        encoder.write_all(json.as_bytes()).unwrap();
        encoder.finish().unwrap()
    }

    #[test]
    fn test_query_local_species_in_bbox_normal() {
        let grid_data = create_multi_cell_test_grid();
        let temp_dir = tempfile::tempdir().unwrap();
        let grid_path = temp_dir.path().join("test_grid.json.gz");
        std::fs::write(&grid_path, &grid_data).unwrap();

        {
            let mut cache = GRID_DATA.lock().unwrap();
            *cache = None;
        }

        // 查询北京区域：min_lat=39.4, max_lat=41.1, min_lng=115.4, max_lng=117.5
        // 遍历 lat=39..41, lng=115..117 → 命中 (39,116), (40,116), (39,117), (40,117)
        let result = query_local_species_in_bbox(39.4, 41.1, 115.4, 117.5, &grid_path);
        assert!(result.is_some());
        let species = result.unwrap();
        // 并集: 0, 5, 10, 15, 20, 25, 30, 35, 40
        assert_eq!(species, vec![0, 5, 10, 15, 20, 25, 30, 35, 40]);
    }

    #[test]
    fn test_query_local_species_in_bbox_empty_bbox() {
        let grid_data = create_multi_cell_test_grid();
        let temp_dir = tempfile::tempdir().unwrap();
        let grid_path = temp_dir.path().join("test_grid.json.gz");
        std::fs::write(&grid_path, &grid_data).unwrap();

        {
            let mut cache = GRID_DATA.lock().unwrap();
            *cache = None;
        }

        // 全零边界框应返回 None
        let result = query_local_species_in_bbox(0.0, 0.0, 0.0, 0.0, &grid_path);
        assert!(result.is_none());
    }

    #[test]
    fn test_query_local_species_in_bbox_no_data_area() {
        let grid_data = create_multi_cell_test_grid();
        let temp_dir = tempfile::tempdir().unwrap();
        let grid_path = temp_dir.path().join("test_grid.json.gz");
        std::fs::write(&grid_path, &grid_data).unwrap();

        {
            let mut cache = GRID_DATA.lock().unwrap();
            *cache = None;
        }

        // 海洋区域（无网格数据）
        let result = query_local_species_in_bbox(10.0, 12.0, 10.0, 12.0, &grid_path);
        assert!(result.is_none());
    }

    #[test]
    fn test_query_local_species_in_bbox_single_cell() {
        let grid_data = create_multi_cell_test_grid();
        let temp_dir = tempfile::tempdir().unwrap();
        let grid_path = temp_dir.path().join("test_grid.json.gz");
        std::fs::write(&grid_path, &grid_data).unwrap();

        {
            let mut cache = GRID_DATA.lock().unwrap();
            *cache = None;
        }

        // 仅覆盖一个网格 (25, 102)
        let result = query_local_species_in_bbox(25.1, 25.9, 102.1, 102.9, &grid_path);
        assert!(result.is_some());
        let species = result.unwrap();
        assert_eq!(species, vec![100, 200]);
    }

    #[test]
    fn test_query_local_species_in_bbox_boundary_cross() {
        let grid_data = create_multi_cell_test_grid();
        let temp_dir = tempfile::tempdir().unwrap();
        let grid_path = temp_dir.path().join("test_grid.json.gz");
        std::fs::write(&grid_path, &grid_data).unwrap();

        {
            let mut cache = GRID_DATA.lock().unwrap();
            *cache = None;
        }

        // 北京：min_lat=39.4, max_lat=41.1 → lat=39..41（2 行）
        // 仅查 lng=116 列
        let result = query_local_species_in_bbox(39.4, 41.1, 116.0, 116.9, &grid_path);
        assert!(result.is_some());
        let species = result.unwrap();
        // (39,116): [0,5,10], (40,116): [5,15,20] → 并集: 0,5,10,15,20
        assert_eq!(species, vec![0, 5, 10, 15, 20]);
    }
}
