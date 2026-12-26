//! Optional YOLO11n pose pass over the unrotated medium preview.
//! Points use the same image-relative coordinates as DetectionBox.
use super::bird_detection::{canvas_to_input, DetectionBox};
use anyhow::{ensure, Context, Result};
use image::{imageops, Rgb, RgbImage};
use ort::{session::Session, value::Tensor};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};

const SIDE: u32 = 416;
const CANDIDATES: usize = 3549;
const EYE_THRESHOLD: f32 = 0.99;
const MIN_SPAN: f32 = 64.;
const CROP_PADDING: f32 = 1.45;
const MIN_CROP_CONFIDENCE: f32 = 0.75;

#[derive(Clone, Copy, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BirdEye {
    pub x: f32,
    pub y: f32,
    pub confidence: f32,
    pub focus_score: Option<u8>,
    /// Estimated visible diameter divided by the preview's longer side.
    /// Zero only before sizing or when reading a pre-sizing cache entry.
    #[serde(default)]
    pub diameter_ratio: f32,
}

impl BirdEye {
    pub fn matches(&self, bird: &DetectionBox) -> bool {
        (EYE_THRESHOLD..=1.).contains(&self.confidence)
            && (bird.x1..=bird.x2).contains(&self.x)
            && (bird.y1..=bird.y2).contains(&self.y)
    }
}

pub struct EyeDetector {
    session: Session,
    model_id: String,
}

#[derive(Serialize, Deserialize)]
struct CachedEye {
    key: String,
    eye: Option<BirdEye>,
}

/// An integer crop in the unrotated preview. Keep the actual extents after
/// shifting at the image edges, including for panoramas with a short side.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Region {
    x: u32,
    y: u32,
    w: u32,
    h: u32,
}

impl Region {
    fn around(bird: &DetectionBox, (w, h): (u32, u32), span: f32) -> Self {
        let side = (span * CROP_PADDING).round() as u32;
        let origin = |a: f32, b: f32, size: u32| {
            let start = ((a + b) * size as f32 - side as f32) * 0.5;
            (start.round() as u32).min(size.saturating_sub(side))
        };
        Self {
            x: origin(bird.x1, bird.x2, w),
            y: origin(bird.y1, bird.y2, h),
            w: side.min(w),
            h: side.min(h),
        }
    }

    fn relative_box(self, bird: &DetectionBox, (w, h): (u32, u32)) -> DetectionBox {
        let x = |a: f32| (a * w as f32 - self.x as f32) / self.w as f32;
        let y = |a: f32| (a * h as f32 - self.y as f32) / self.h as f32;
        DetectionBox::new(
            x(bird.x1),
            y(bird.y1),
            x(bird.x2),
            y(bird.y2),
            bird.confidence,
        )
    }

    fn restore(self, mut eye: BirdEye, (w, h): (u32, u32)) -> BirdEye {
        eye.x = (self.x as f32 + eye.x * self.w as f32) / w as f32;
        eye.y = (self.y as f32 + eye.y * self.h as f32) / h as f32;
        eye
    }
}

impl EyeDetector {
    pub fn load(path: &Path) -> Result<Self> {
        let model = std::fs::read(path)?;
        let session = Session::builder()?
            .with_intra_threads(2)
            .map_err(|e| anyhow::anyhow!(e.to_string()))?
            .commit_from_memory(&model)?;
        Ok(Self {
            session,
            model_id: format!("{:x}", md5::compute(&model)),
        })
    }

    // Store separately from classification writes. A cached null is a completed
    // prediction. Errors/cancellation never become negative cache entries.
    pub fn locate(
        &mut self,
        medium: &Path,
        cache: &Path,
        bird: &DetectionBox,
        cancelled: &AtomicBool,
    ) -> Result<Option<BirdEye>> {
        if cancelled.load(Ordering::Acquire) {
            return Ok(None);
        }
        let jpeg = std::fs::read(medium)?;
        // Detection confidence controls crop eligibility. Species/region do not.
        let key = format!(
            "v3:{}:{:x}:{}:{}:{}:{}:{}",
            self.model_id,
            md5::compute(&jpeg),
            bird.x1,
            bird.y1,
            bird.x2,
            bird.y2,
            bird.confidence,
        );
        let cached = std::fs::read(cache)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<CachedEye>(&bytes).ok())
            .filter(|hit| hit.key == key);
        if let Some(hit) = &cached {
            if hit
                .eye
                .is_none_or(|p| p.diameter_ratio > 0. && p.diameter_ratio <= 1.)
            {
                return Ok(hit.eye);
            }
        }

        let image = image::load_from_memory(&jpeg)?.into_rgb8();
        // Upgrade existing positions without running pose inference a second time.
        let mut eye = match &cached {
            Some(hit) => hit.eye,
            None => self.predict(&image, bird, cancelled)?,
        };
        if cancelled.load(Ordering::Acquire) {
            return Ok(None);
        }
        if let Some(point) = &mut eye {
            if cached.is_none() {
                point.focus_score = eye_focus(&image, point, bird);
            }
            point.diameter_ratio = eye_diameter_ratio(&image, point, bird);
        }
        if !cancelled.load(Ordering::Acquire) {
            let record = serde_json::to_vec(&CachedEye { key, eye })?;
            if let Err(error) = std::fs::write(cache, record) {
                log::debug!("鸟眼缓存写入失败: {error}");
            }
        }
        Ok(eye)
    }

    fn predict(
        &mut self,
        image: &RgbImage,
        bird: &DetectionBox,
        cancelled: &AtomicBool,
    ) -> Result<Option<BirdEye>> {
        let (w, h) = image.dimensions();
        if !(0. <= bird.x1
            && bird.x1 < bird.x2
            && bird.x2 <= 1.
            && 0. <= bird.y1
            && bird.y1 < bird.y2
            && bird.y2 <= 1.)
        {
            return Ok(None);
        }
        let span = ((bird.x2 - bird.x1) * w as f32).max((bird.y2 - bird.y1) * h as f32);
        if span < MIN_SPAN {
            return Ok(None);
        }
        let fraction = span / w.max(h) as f32;
        let crop = fraction < 0.60 && (MIN_CROP_CONFIDENCE..=1.).contains(&bird.confidence);
        // Below 1/4 of the frame the bird would occupy at most 104 model
        // pixels. Go straight to the crop. Otherwise preserve a good full view.
        if !crop || fraction >= 0.25 {
            let full = self
                .infer(image, None, cancelled)?
                .filter(|eye| eye.matches(bird));
            if full.is_some() || !crop {
                return Ok(full);
            }
        }
        if cancelled.load(Ordering::Acquire) {
            return Ok(None);
        }
        let region = Region::around(bird, (w, h), span);
        let view = imageops::crop_imm(image, region.x, region.y, region.w, region.h);
        let target = region.relative_box(bird, (w, h));
        Ok(self
            .infer(&*view, Some(&target), cancelled)?
            .map(|eye| region.restore(eye, (w, h)))
            .filter(|eye| eye.matches(bird)))
    }

    fn infer(
        &mut self,
        image: &impl image::GenericImageView<Pixel = Rgb<u8>>,
        target: Option<&DetectionBox>,
        cancelled: &AtomicBool,
    ) -> Result<Option<BirdEye>> {
        if cancelled.load(Ordering::Acquire) {
            return Ok(None);
        }
        let (width, height) = image.dimensions();
        let scale = SIDE as f32 / width.max(height) as f32;
        let w = ((width as f32 * scale).round() as u32).max(1);
        let h = ((height as f32 * scale).round() as u32).max(1);
        let mut canvas = RgbImage::from_pixel(SIDE, SIDE, Rgb([114; 3]));
        let resized = imageops::resize(image, w, h, imageops::FilterType::Triangle);
        imageops::replace(
            &mut canvas,
            &resized,
            ((SIDE - w) / 2).into(),
            ((SIDE - h) / 2).into(),
        );
        let input = Tensor::from_array(canvas_to_input(&canvas))?;
        if cancelled.load(Ordering::Acquire) {
            return Ok(None);
        }
        let outputs = self.session.run(ort::inputs!["images" => input])?;
        let (shape, data) = outputs
            .get("output0")
            .context("缺少鸟眼模型输出")?
            .try_extract_tensor::<f32>()?;
        parse(shape, data, w, h, target)
    }
}

/// The pose model locates a point. Look for a consistent rim around that point
/// in the native preview, ignoring isolated glints and straight feather edges.
/// This estimate only sizes the overlay. It never moves or scores the eye.
fn eye_diameter_ratio(image: &RgbImage, eye: &BirdEye, bird: &DetectionBox) -> f32 {
    let (w, h) = image.dimensions();
    let long = w.max(h) as f32;
    let span = ((bird.x2 - bird.x1) * w as f32).max((bird.y2 - bird.y1) * h as f32);
    let fallback = span * 0.026 / long;
    if span < 150. {
        return fallback;
    }
    let cx = eye.x * w as f32 - 0.5;
    let cy = eye.y * h as f32 - 0.5;
    let edge = cx.min(cy).min(w as f32 - 1. - cx).min(h as f32 - 1. - cy);
    let min_radius = (span * 0.006).ceil().max(2.) as u32;
    let max_radius = (span * 0.035).min(72.).min(edge * 0.75) as u32;
    if min_radius >= max_radius {
        return fallback;
    }
    let directions: [_; 16] =
        std::array::from_fn(|i| (i as f32 * std::f32::consts::TAU / 16.).sin_cos());
    let mut size = fallback;
    let mut best = 12.;
    for radius in min_radius..=max_radius {
        let r = radius as f32;
        let gap = (r * 0.23).max(1.);
        let mut contrast = directions.map(|(dx, dy)| {
            let sample = |d: f32| {
                let x = (cx + dx * d).round() as u32;
                let y = (cy + dy * d).round() as u32;
                let [red, green, blue] = image.get_pixel(x, y).0;
                (red as f32 + 2. * green as f32 + blue as f32) * 0.25
            };
            sample(r + gap) - sample(r - gap)
        });
        contrast.sort_unstable_by(f32::total_cmp);
        // Require a shared direction of contrast on at least 11 of 16 rays.
        let strength = contrast[5].max(-contrast[10]);
        if strength > best {
            best = strength;
            size = 2. * r / long;
        }
    }
    size
}

/// Local detail in the unrotated preview. This is a separate comparison aid, not
/// a calibrated probability. Skip small, clipped and nearly flat patches.
fn eye_focus(image: &RgbImage, eye: &BirdEye, bird: &DetectionBox) -> Option<u8> {
    let (w, h) = image.dimensions();
    let span = ((bird.x2 - bird.x1) * w as f32).max((bird.y2 - bird.y1) * h as f32);
    if !eye.matches(bird) || !span.is_finite() || span < 160.0 {
        return None;
    }
    let radius = (span * 0.08).round().min(72.) as u32;
    let cx = (eye.x * w as f32).round() as u32;
    let cy = (eye.y * h as f32).round() as u32;
    if cx < radius || cy < radius || cx + radius >= w || cy + radius >= h {
        return None;
    }
    let side = 2 * radius + 1;
    let patch = imageops::crop_imm(image, cx - radius, cy - radius, side, side).to_image();
    // Suppress isolated sensor/JPEG noise before measuring the second derivative.
    let gray = imageops::blur(&imageops::grayscale(&patch), 0.8);
    let luma = |x, y| gray.get_pixel(x, y)[0] as f64;
    let (mut weights, mut sum, mut squares, mut energy) = (0., 0., 0., 0.);
    for y in 1..side - 1 {
        for x in 1..side - 1 {
            let d2 = x.abs_diff(radius).pow(2) + y.abs_diff(radius).pow(2);
            if d2 >= radius * radius {
                continue;
            }
            let weight = (1. - d2 as f64 / (radius * radius) as f64).powi(2);
            let center = luma(x, y);
            let lap =
                4. * center - luma(x - 1, y) - luma(x + 1, y) - luma(x, y - 1) - luma(x, y + 1);
            weights += weight;
            sum += weight * center;
            squares += weight * center * center;
            energy += weight * lap.clamp(-48., 48.).powi(2);
        }
    }
    let variance = squares / weights - (sum / weights).powi(2);
    if variance < 16. {
        return None;
    }
    // A weighted RMS of 5 luma levels maps to the midpoint. Keep headroom
    // for crisp eyelashes and specular highlights without saturating at 100.
    let detail = (energy / weights).sqrt();
    Some((100. * detail / (detail + 5.)).round() as u8)
}

// [cx, cy, width, height, bird score, beak (x,y,v), left eye, right eye, ...]
fn parse(
    shape: &[i64],
    data: &[f32],
    w: u32,
    h: u32,
    target: Option<&DetectionBox>,
) -> Result<Option<BirdEye>> {
    ensure!(
        shape == [1, 23, CANDIDATES as i64] && data.len() == 23 * CANDIDATES,
        "鸟眼模型输出尺寸异常"
    );
    let scores = &data[4 * CANDIDATES..5 * CANDIDATES];
    let Some((index, _)) = scores
        .iter()
        .enumerate()
        .filter(|(_, score)| (0.5..=1.).contains(*score))
        .max_by(|(_, a), (_, b)| a.total_cmp(b))
    else {
        return Ok(None);
    };
    let value = |channel: usize| data[channel * CANDIDATES + index];
    let x = |v: f32| (v - ((SIDE - w) / 2) as f32) / w as f32;
    let y = |v: f32| (v - ((SIDE - h) / 2) as f32) / h as f32;
    if let Some(bird) = target {
        // Magnification can make nearby foliage or a different bird look
        // convincing. Check the pose box independently of keypoint visibility.
        if value(4) < 0.80 || !(0..4).all(|i| value(i).is_finite()) {
            return Ok(None);
        }
        let pose = DetectionBox::new(
            x(value(0) - value(2) * 0.5),
            y(value(1) - value(3) * 0.5),
            x(value(0) + value(2) * 0.5),
            y(value(1) + value(3) * 0.5),
            value(4),
        );
        if pose.iou(bird) < 0.55 {
            return Ok(None);
        }
    }
    let eye = [8, 11]
        .into_iter()
        .map(|c| BirdEye {
            x: x(value(c)),
            y: y(value(c + 1)),
            confidence: value(c + 2),
            focus_score: None,
            diameter_ratio: 0.,
        })
        .filter(|p| {
            (EYE_THRESHOLD..=1.).contains(&p.confidence)
                && (0.0..=1.).contains(&p.x)
                && (0.0..=1.).contains(&p.y)
                && target.is_none_or(|bird| p.matches(bird))
        })
        .max_by(|a, b| a.confidence.total_cmp(&b.confidence));
    Ok(eye)
}

#[cfg(test)]
mod tests {
    use super::*;

    const SHAPE: [i64; 3] = [1, 23, CANDIDATES as i64];

    fn point(x: f32, y: f32) -> BirdEye {
        BirdEye {
            x,
            y,
            confidence: 0.999,
            focus_score: None,
            diameter_ratio: 0.,
        }
    }

    #[test]
    fn diameter_tracks_visible_rim_at_fixed_bird_size() {
        let bird = DetectionBox::new(0., 0., 1., 1., 0.95);
        for radius in [5., 10., 16.] {
            let image = RgbImage::from_fn(601, 401, |x, y| {
                let d = (x as f32 - 300.).hypot(y as f32 - 200.);
                // Dark iris with a small catchlight and a soft boundary.
                let tone = if d < 1.5 {
                    245.
                } else {
                    24. + 145. * (0.5 + (d - radius) / 2.).clamp(0., 1.)
                };
                Rgb([tone as u8; 3])
            });
            let size = eye_diameter_ratio(&image, &point(0.5, 0.5), &bird);
            assert!(
                (size * 601. - 2. * radius).abs() <= 0.4 * radius,
                "{size} for {radius}"
            );
            assert_eq!(
                size,
                eye_diameter_ratio(&imageops::rotate90(&image), &point(0.5, 0.5), &bird)
            );
        }
    }

    #[test]
    fn diameter_falls_back_on_edges_flat_patches_and_unresolved_birds() {
        let image = RgbImage::from_fn(600, 400, |x, _| Rgb([if x < 300 { 0 } else { 255 }; 3]));
        let bird = DetectionBox::new(0., 0., 1., 1., 0.95);
        for (x, y) in [(0., 0.), (1., 1.), (0.5, 0.5), (0.9, 0.5), (0.99, 0.5)] {
            let ratio = eye_diameter_ratio(&image, &point(x, y), &bird);
            assert!((ratio - 0.026).abs() < 1e-6);
        }
        let small = DetectionBox::new(0.4, 0.4, 0.6, 0.6, 0.95);
        assert!((eye_diameter_ratio(&image, &point(0.5, 0.5), &small) - 0.0052).abs() < 1e-6);
    }

    #[test]
    fn eye_score_skips_inadequate_detail() {
        let bird = DetectionBox::new(0., 0., 1., 1., 0.9);
        let flat = RgbImage::from_pixel(400, 300, Rgb([90; 3]));
        assert_eq!(eye_focus(&flat, &point(0.5, 0.5), &bird), None);
        let image = RgbImage::from_fn(400, 300, |x, _| Rgb([((x % 9) * 22) as u8; 3]));
        let tiny = DetectionBox::new(0.4, 0.4, 0.6, 0.6, 0.9);
        assert_eq!(eye_focus(&image, &point(0.5, 0.5), &tiny), None);
        for (x, y) in [
            (0., 0.5),
            (1., 0.5),
            (0.5, 0.01),
            (0.5, 0.99),
            (f32::NAN, 0.5),
        ] {
            assert_eq!(eye_focus(&image, &point(x, y), &bird), None);
        }
        assert_eq!(
            eye_focus(
                &image,
                &point(0.5, 0.5),
                &DetectionBox::new(0., 0., 0.4, 1., 0.9)
            ),
            None
        );
    }

    #[test]
    fn eye_detail_is_local_and_falls_with_blur() {
        let bird = DetectionBox::new(0., 0., 1., 1., 0.9);
        let eye = point(0.5, 0.5);
        let image = RgbImage::from_fn(240, 240, |x, y| {
            Rgb([if (x / 7 + y / 7) % 2 == 0 { 42 } else { 213 }; 3])
        });
        let score = |img: &RgbImage| eye_focus(img, &eye, &bird).unwrap();
        let sharp = score(&image);
        let soft = score(&imageops::blur(&image, 1.5));
        let softer = score(&imageops::blur(&image, 2.6));
        assert!(sharp <= 100 && sharp > soft && soft > softer);
        let mut changed = image.clone();
        for (x, y, pixel) in changed.enumerate_pixels_mut() {
            if x.abs_diff(120) > 24 || y.abs_diff(120) > 24 {
                *pixel = Rgb([0; 3]);
            }
        }
        assert_eq!(score(&changed), sharp);
        assert_eq!(score(&imageops::rotate90(&image)), sharp);
    }

    fn prediction() -> Vec<f32> {
        let mut values = vec![0.; 23 * CANDIDATES];
        for (c, x) in [
            (4, 0.90),
            (8, 140.),
            (9, 210.),
            (10, 0.991),
            (11, 156.),
            (12, 104.),
            (13, 0.999),
        ] {
            values[c * CANDIDATES + 3] = x;
        }
        values
    }

    #[test]
    fn crop_round_trips_at_edges_and_on_narrow_frames() {
        for (dims, coords, expected) in [
            (
                (1000, 600),
                [0.9, 0.9, 1., 1.],
                Region {
                    x: 855,
                    y: 455,
                    w: 145,
                    h: 145,
                },
            ),
            (
                (100, 800),
                [0., 0., 0.8, 0.125],
                Region {
                    x: 0,
                    y: 0,
                    w: 100,
                    h: 145,
                },
            ),
            (
                (800, 100),
                [0.5, 0., 0.625, 0.7],
                Region {
                    x: 378,
                    y: 0,
                    w: 145,
                    h: 100,
                },
            ),
        ] {
            let [x1, y1, x2, y2] = coords;
            let bird = DetectionBox::new(x1, y1, x2, y2, 0.95);
            let region = Region::around(&bird, dims, 100.);
            assert_eq!(region, expected);
            let local = region.relative_box(&bird, dims);
            for (x, y, px, py) in [(local.x1, local.y1, x1, y1), (local.x2, local.y2, x2, y2)] {
                let eye = region.restore(point(x, y), dims);
                assert!((eye.x - px).abs() < 1e-6 && (eye.y - py).abs() < 1e-6);
            }
        }
    }

    #[test]
    fn crop_requires_confident_overlapping_pose_and_in_box_eye() {
        let bird = DetectionBox::new(0.2, 0.15, 0.8, 0.85, 0.95);
        let read = |v: &[f32]| parse(&SHAPE, v, 416, 208, Some(&bird)).unwrap();
        let mut values = prediction();
        for (i, value) in [(0, 208.), (1, 208.), (2, 250.), (3, 145.)] {
            values[i * CANDIDATES + 3] = value;
        }
        // The higher-scoring eye is in the margin.
        let eye = read(&values).unwrap();
        assert_eq!(eye.confidence, 0.991);
        assert!(eye.matches(&bird));
        for (i, value) in [
            (0, 12.),
            (1, f32::NAN),
            (2, f32::INFINITY),
            (3, -145.),
            (4, 0.79),
            (8, 0.),
            (10, 0.989),
        ] {
            let mut invalid = values.clone();
            invalid[i * CANDIDATES + 3] = value;
            assert_eq!(read(&invalid), None);
        }
    }

    #[test]
    fn removes_padding_for_landscape_and_portrait() {
        let values = prediction();
        let wide = parse(&SHAPE, &values, 416, 208, None).unwrap().unwrap();
        assert_eq!((wide.x, wide.y), (0.375, 0.));
        let tall = parse(&SHAPE, &values, 208, 416, None).unwrap().unwrap();
        assert_eq!((tall.x, tall.y), (0.25, 0.25));
        assert!(tall.matches(&DetectionBox::new(0., 0., 0.4, 0.3, 0.8)));
        assert!(!tall.matches(&DetectionBox::new(0.5, 0.5, 0.9, 0.9, 0.9)));
    }

    #[test]
    fn rejects_low_confidence_padding_and_invalid_output() {
        let mut values = prediction();
        assert!(parse(&[1, 5, 8400], &values, 416, 416, None).is_err());
        assert!(parse(&SHAPE, &values[..100], 416, 416, None).is_err());
        values[13 * CANDIDATES + 3] = 0.989;
        assert_eq!(
            parse(&SHAPE, &values, 416, 416, None)
                .unwrap()
                .unwrap()
                .confidence,
            0.991
        );
        values[10 * CANDIDATES + 3] = f32::NAN;
        assert_eq!(parse(&SHAPE, &values, 416, 416, None).unwrap(), None);
        assert_eq!(parse(&SHAPE, &prediction(), 100, 416, None).unwrap(), None);
        let mut weak = prediction();
        weak[4 * CANDIDATES + 3] = 0.49;
        assert_eq!(parse(&SHAPE, &weak, 416, 416, None).unwrap(), None);
    }

    #[test]
    #[ignore = "需要本地鸟眼模型及翠鸟测试图"]
    fn real_eye_inference_and_cache() {
        let model = std::env::var_os("BULBUL_TEST_EYE_MODEL").unwrap();
        let sample = std::env::var_os("BULBUL_TEST_EYE_PHOTO").unwrap();
        let tmp = tempfile::tempdir().unwrap();
        let preview = tmp.path().join("medium.jpg");
        let cache = tmp.path().join("eye.json");
        let mut detector = EyeDetector::load(Path::new(&model)).unwrap();
        let flag = AtomicBool::new(false);
        let bird = DetectionBox::new(0.2, 0.1, 0.75, 0.9, 0.95);
        std::fs::copy(sample, &preview).unwrap();
        std::fs::write(&cache, br#"{"key":"v2:old","eye":null}"#).unwrap();
        let now = std::time::Instant::now();
        let eye = detector
            .locate(&preview, &cache, &bird, &flag)
            .unwrap()
            .unwrap();
        println!("{eye:?} in {:?}", now.elapsed());
        assert!((eye.x - 0.44).abs() < 0.05 && (eye.y - 0.24).abs() < 0.05);
        assert!(eye.focus_score.is_some_and(|s| s > 0 && s <= 100));
        let encoded = serde_json::to_value(eye).unwrap();
        assert!(encoded["focusScore"].is_number());
        assert!(encoded["diameterRatio"]
            .as_f64()
            .is_some_and(|r| r > 0. && r < 0.1));
        assert_eq!(
            detector.locate(&preview, &cache, &bird, &flag).unwrap(),
            Some(eye)
        );
        let image = image::open(&preview).unwrap().into_rgb8();
        let region = imageops::crop_imm(
            &image,
            (eye.x * image.width() as f32).round() as u32 - 128,
            (eye.y * image.height() as f32).round() as u32 - 128,
            256,
            256,
        )
        .to_image();
        let scores = [0., 1.5, 3., 5.].map(|sigma| {
            let img = if sigma == 0. {
                region.clone()
            } else {
                imageops::blur(&region, sigma)
            };
            eye_focus(
                &img,
                &point(0.5, 0.5),
                &DetectionBox::new(0., 0., 1., 1., 1.),
            )
            .unwrap()
        });
        println!("翠鸟同位置逐级模糊 {scores:?}");
        assert!(scores.windows(2).all(|p| p[0] > p[1]));
        let mut hit: CachedEye = serde_json::from_slice(&std::fs::read(&cache).unwrap()).unwrap();
        assert!(hit.key.starts_with("v3:"));
        let mut legacy = serde_json::to_value(&hit).unwrap();
        legacy["eye"]
            .as_object_mut()
            .unwrap()
            .remove("diameterRatio");
        legacy["eye"]["focusScore"] = serde_json::json!(37);
        std::fs::write(&cache, serde_json::to_vec(&legacy).unwrap()).unwrap();
        let upgraded = detector
            .locate(&preview, &cache, &bird, &flag)
            .unwrap()
            .unwrap();
        assert_eq!(
            upgraded,
            BirdEye {
                focus_score: Some(37),
                ..eye
            }
        );
        assert_eq!(
            serde_json::from_slice::<CachedEye>(&std::fs::read(&cache).unwrap())
                .unwrap()
                .eye,
            Some(upgraded)
        );
        hit.eye = None;
        std::fs::write(&cache, serde_json::to_vec(&hit).unwrap()).unwrap();
        assert_eq!(
            detector.locate(&preview, &cache, &bird, &flag).unwrap(),
            None
        );
        let other = DetectionBox::new(0., 0., 0.8, 0.8, 0.9);
        assert!(detector
            .locate(&preview, &cache, &other, &flag)
            .unwrap()
            .is_some());
        let wrong = DetectionBox::new(0., 0., 0.2, 0.9, 0.9);
        assert_eq!(
            detector.locate(&preview, &cache, &wrong, &flag).unwrap(),
            None
        );
        detector.model_id.push('x');
        assert_eq!(
            detector.locate(&preview, &cache, &bird, &flag).unwrap(),
            Some(eye)
        );
        let before = std::fs::read(&cache).unwrap();
        std::fs::write(&preview, b"invalid replacement").unwrap();
        assert!(detector.locate(&preview, &cache, &bird, &flag).is_err());
        flag.store(true, Ordering::Release);
        assert_eq!(
            detector.locate(&preview, &cache, &bird, &flag).unwrap(),
            None
        );
        assert_eq!(before, std::fs::read(&cache).unwrap());
    }

    #[test]
    #[ignore = "需要本地鸟眼模型及翠鸟测试图"]
    fn real_small_bird_in_portrait_near_edge() {
        let model = std::env::var_os("BULBUL_TEST_EYE_MODEL").unwrap();
        let mut detector = EyeDetector::load(Path::new(&model)).unwrap();
        let photo = image::open(std::env::var_os("BULBUL_TEST_EYE_PHOTO").unwrap()).unwrap();
        let thumb = photo
            .resize(200, 200, imageops::FilterType::Triangle)
            .into_rgb8();
        let mut image = RgbImage::from_pixel(700, 1200, Rgb([127; 3]));
        imageops::replace(&mut image, &thumb, 500, 0);
        let x = |v: f32| (500. + v * thumb.width() as f32) / 700.;
        let y = |v: f32| v * thumb.height() as f32 / 1200.;
        // Outline of the kingfisher, excluding the perch.
        let mut bird = DetectionBox::new(x(0.2), y(0.15), x(0.575), y(0.63), 0.95);
        let tmp = tempfile::tempdir().unwrap();
        let preview = tmp.path().join("portrait.jpg");
        let cache = tmp.path().join("eye.json");
        image.save(&preview).unwrap();
        let flag = AtomicBool::new(false);
        for invalid in [
            DetectionBox::new(x(0.2), y(0.1), x(0.75), y(0.9), 0.95),
            DetectionBox::new(0.5, 0.1, 0.55, 0.14, 0.9),
            DetectionBox::new(0.8, 0., 0.5, 0.3, 0.9),
            DetectionBox::new(0., f32::NAN, 0.5, 0.3, 0.9),
        ] {
            assert_eq!(detector.predict(&image, &invalid, &flag).unwrap(), None);
        }
        let eye = detector
            .locate(&preview, &cache, &bird, &flag)
            .unwrap()
            .unwrap();
        assert!((eye.x - x(0.44)).abs() * 700. < 9. && (eye.y - y(0.24)).abs() * 1200. < 9.);
        assert_eq!(eye.focus_score, None);
        let before = std::fs::read(&cache).unwrap();
        bird.confidence = 0.60;
        detector.locate(&preview, &cache, &bird, &flag).unwrap();
        assert_ne!(before, std::fs::read(&cache).unwrap());
    }
}
