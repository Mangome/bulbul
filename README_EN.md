<div align="center">
  <img src="https://github.com/user-attachments/assets/799992f4-42de-41a7-85bd-f9509319dbe6" alt="Bulbul Logo" width="128" height="128">
</div>

# Bulbul - Rapid RAW Image Culling

[![Tauri](https://img.shields.io/badge/Tauri-2-blue?logo=tauri)](https://tauri.app)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react)](https://react.dev)
[![Rust](https://img.shields.io/badge/Rust-stable-CE422B?logo=rust)](https://www.rust-lang.org)

[中文文档](README.md) · [Download Bulbul](#download-and-install)

**Shoot in bursts, cull with ease!**

Bulbul is a desktop app for bird photographers. It groups burst shots by capture time and visual similarity. Zoom the whole burst together, pin a reference shot, then review and export picks across groups.

![Bulbul showing burst shots and the group filmstrip](https://github.com/user-attachments/assets/01c337d0-4cf2-4a1e-b64b-c496ade316aa)

## Download and install

Choose an installer under **Assets** on [GitHub Releases](https://github.com/Mangome/bulbul/releases). The following links point to the latest stable version synced to the mainland China mirror.

- **Windows x64** — Download the [MSI installer](https://bulbul-releases-1317922524.cos.ap-guangzhou.myqcloud.com/releases/latest/bulbul-x64.msi) and double-click it to run it.
- **macOS (Apple Silicon)** — Open the [DMG](https://bulbul-releases-1317922524.cos.ap-guangzhou.myqcloud.com/releases/latest/bulbul-aarch64.dmg) and drag Bulbul to Applications.

When the main window opens, Bulbul checks the mirror for updates and tries GitHub if it cannot connect. You can also check, download, and install updates under **Settings → Version updates** (设置 → 版本更新). If a download fails, use the links above to install manually.

## Cull your first burst

1. **Open a folder.** Choose a photo folder in the system dialog on first launch. Bulbul reopens the last successfully loaded folder on subsequent launches. Picks last only for the current session. Drag in a folder or press `Ctrl+O` to switch. Bulbul skips subfolders.
2. **Browse a burst.** Switch groups on the bottom filmstrip or click the group number at the bottom left to open Group overview (分组总览). In narrow windows the number moves to the top left. Scroll through long bursts and click photos to toggle picks. Bird detection and scoring continue in the background.
3. **Pin a reference.** Move the focus corners with the arrow keys and press `C`. The left shot stays fixed. Use the arrows or filmstrip to change the right shot, even across screens. Click the pin to swap sides or a checkmark to select either shot.
4. **Review and export.** Open Picks (已选). Click a photo to return to its group or uncheck it to remove it. Clearing all picks requires confirmation. Export (导出) copies originals, adds `_1`, `_2`, etc. to avoid overwrites, and keeps your picks. If some copies fail, you can retry just those files.

### Grouping and focus scores

Open **Settings → Grouping** (设置 → 分组参数) to adjust similarity (50%–100%, default 90%) and the time gap (1–120 seconds, default 10 seconds). If two separate actions end up in one group, raise the similarity threshold or shorten the gap. If a single burst splits across groups, try the opposite. Bulbul regroups the photos without rescanning the folder.

- **Focus scores** range from 0 to 100. If a photo contains several birds, Bulbul scores the area around the bird it detected with the highest confidence. Photos with no detected bird have no score.
- **The target icon** marks the photo with the highest score in the group. It may move as more scores come in.
- **Synchronized zoom.** Point at a detail and press `Z`, or click the magnifier to restore your previous view. The first automatic zoom centers on the eye when available, then the detected bird or the frame center. You can also pinch over a photo. Click or drag the small navigator to adjust your view. Moving the pointer away leaves the crop in place. Two-finger scrolling pans a zoomed group that fits on screen and scrolls through longer groups.
- **Bird eye alignment (optional).** Run `uv run scripts/prepare_bird_eye.py` from the repository root to [install the local model](docs/bird-eye.md), then restart Bulbul. Hover over a photo to check that the green square is centered on the bird’s eye. Click the eye icon or press `E` for a 4× view and compare local sharpness across similar frames. Enable automatic alignment in View options. Point and press `Z` to inspect another detail. Eye scores leave whole-bird rankings unchanged.

### Bird identification and species counts

- Under **More → Settings** (更多操作 → 设置), enable **Bird detection boxes** (鸟种检测框). Green indicates species confidence of at least 85%, orange indicates 50% to under 85%, and yellow marks a bird without a species label. Identification confidence and focus score measure different things.
- Choose **More → Species statistics → Shooting region** (更多操作 → 鸟种统计 → 拍摄地域). New installations default to China and give common Chinese birds more weight. Choose a province to include local distributions, or select Global to turn off geographic weighting. Bulbul remembers saved locations and preserves detection boxes and focus scores when you switch regions. See the [evaluation and methodology](docs/bird-identification.md). The China weights use the [eBird Observation Dataset](https://doi.org/10.15468/aomfnb) from the Cornell Lab of Ornithology via GBIF under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- Open **Species statistics** (鸟种统计) to see the number of picks and total photos for each species. In wide windows you can also click the bird name next to the folder. A species counts once per photo when identification confidence reaches 85%. Photos with detected birds but no species meeting that threshold appear under **Unidentified** (未识别).
- Each row shows a crop of the first matching photo. Click a species or **Unidentified** to jump to that photo and keep your current picks.

### Navigation and shortcuts

Click the folder name to copy its full path. Use More (更多操作) to switch themes, open species counts, or change settings for photo information, detection boxes, and RGB histograms. Right-click a photo to open the original or show it in your file manager.

| Action | Shortcut or mouse control |
| --- | --- |
| Open or switch folders | `Ctrl+O` |
| Scroll vertically | Mouse wheel |
| Previous / next group | `A` / `D` or `W` / `S` |
| Move focus or switch the right shot | Arrow keys |
| Toggle the current pick or right shot | Space |
| Compare / zoom / photo information | `C` / `Z` / `I` |
| Align bird eyes when available | `E` |
| View one photo / return to the burst | `F` |
| Select the entire current group and keep other picks | `Ctrl+A` |
| Undo selection | `Ctrl+Z` |
| Restore full frame, then return to burst | `Esc` |
| Export selected photos | `Ctrl+E` |
| Show keyboard shortcuts | `?` |

On macOS, use `⌘` in place of `Ctrl`.

### Cache management

Bulbul reuses cached previews and analysis results when you reopen a folder. Under **Settings → Cache management** (设置 → 缓存管理), you can check disk usage, reprocess the current folder, or clear the cache. Clearing the cache triggers another pass over the open folder and leaves your originals intact.

## Supported image formats

Bulbul extracts the embedded JPEG from each RAW file for preview. A file without a readable embedded JPEG may fail to preview even if its extension appears below.

### RAW formats

| Format | Vendor | Verified |
| --- | --- | --- |
| NEF | Nikon | ✅ |
| CR2 | Canon | ✅ |
| CR3 | Canon | ✅ |
| ARW | Sony | ✅ |
| DNG | Adobe | ✅ |
| RAF | Fujifilm | ✅ |
| ORF | Olympus | ✅ |
| RW2 | Panasonic | ✅ |
| PEF | Pentax | Pending |

### Non-RAW formats

| Format | EXIF support |
| --- | --- |
| JPG / JPEG | Supported |
| PNG | Skipped |
| TIFF / TIF | Supported |
| WebP | Best effort |

## Development

Use Node.js 22, npm, and [stable Rust](https://rustup.rs) to match the [release workflow](.github/workflows/release.yml). The locked versions of `image` and `ort` require Rust 1.88 or later. Install the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/) for your operating system first.

Run these commands from the repository root to start the desktop app.

```bash
npm ci
npm run tauri dev
```

Tauri starts Vite automatically. Running `npm run dev` alone starts only the frontend server. Folder selection, image processing, and export require the desktop app.

| Task | Command |
| --- | --- |
| Check TypeScript types | `npx tsc --noEmit` |
| Run frontend tests | `npx vitest run` |
| Run a single frontend test file | `npx vitest run src/hooks/useImageLoader.test.ts` |
| Check Rust code | `cargo check --manifest-path src-tauri/Cargo.toml` |
| Run Rust tests | `cargo test --manifest-path src-tauri/Cargo.toml` |
| Run focus scoring tests | `cargo test --manifest-path src-tauri/Cargo.toml focus_score` |
| Build the frontend | `npm run build` |
| Build the desktop executable without packaging | `npm run tauri -- build --no-bundle` |
| Build the desktop installer | `npm run tauri build` |

## Technology and acknowledgments

- The frontend uses React 18, TypeScript, Zustand, Canvas 2D, and Vite 6.
- The Tauri 2 and Rust backend uses pHash for visual similarity and the variance of the Laplacian for local sharpness.
- Bulbul uses [YOLOv8s](https://github.com/ultralytics/ultralytics) for bird detection and a ResNet34 model from [osea_mobile](https://github.com/sun-jiao/osea_mobile) (GPL-3.0) for species identification. The models and species data are in [src-tauri/resources/models](src-tauri/resources/models/).

## License

[GPL-3.0](LICENSE)
