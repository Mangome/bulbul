<div align="center">
  <img src="https://github.com/user-attachments/assets/799992f4-42de-41a7-85bd-f9509319dbe6" alt="Bulbul Logo" width="128" height="128">
</div>

# Bulbul - Rapid RAW Image Culling

[![Tauri](https://img.shields.io/badge/Tauri-2-blue?logo=tauri)](https://tauri.app)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react)](https://react.dev)
[![Rust](https://img.shields.io/badge/Rust-stable-CE422B?logo=rust)](https://www.rust-lang.org)

[中文文档](README.md) · [Download Bulbul](#download-and-install)

**Shoot in bursts, cull with ease!**

Bulbul is a desktop app for bird photographers. It groups burst shots by capture time and visual similarity. A crown marks the photo with the highest focus score in each group. Hover over a bird’s eye to check the detail, then export your picks from multiple groups in one go.

![Bulbul showing burst shots and the group filmstrip](https://github.com/user-attachments/assets/01c337d0-4cf2-4a1e-b64b-c496ade316aa)

## Download and install

Choose an installer under **Assets** on [GitHub Releases](https://github.com/Mangome/bulbul/releases). The following links point to the latest stable version synced to the mainland China mirror.

- **Windows x64** — Download the [MSI installer](https://bulbul-releases-1317922524.cos.ap-guangzhou.myqcloud.com/releases/latest/bulbul-x64.msi) and double-click it to run it.
- **macOS (Apple Silicon)** — Open the [DMG](https://bulbul-releases-1317922524.cos.ap-guangzhou.myqcloud.com/releases/latest/bulbul-aarch64.dmg) and drag Bulbul to Applications.

When the main window opens, Bulbul checks the mirror for updates and tries GitHub if it cannot connect. You can also check, download, and install updates under **Settings → Version updates** (设置 → 版本更新). If a download fails, use the links above to install manually.

## Cull your first burst

1. **Open a folder.** Click **Select folder** (选择文件夹) on the welcome screen or drag a folder onto it. Bulbul scans only that folder and skips subfolders.
2. **Compare shots.** Scroll through the photos, click a group in the bottom filmstrip, or click the progress bar in the top center to see all groups. You can start browsing as soon as grouping finishes. Bird detection and focus scoring continue locally in the background.
3. **Select and export.** Click a photo to select it or click again to deselect it. You can select across groups. Click **Export** (导出) and choose a destination. Bulbul copies the original RAW and non-RAW files unchanged. If a name is already in use, Bulbul adds `_1`, `_2`, and so on to the new copy.

### Grouping and focus scores

Open **Settings → Grouping** (设置 → 分组参数) to adjust similarity (50%–100%, default 90%) and the time gap (1–120 seconds, default 10 seconds). If two separate actions end up in one group, raise the similarity threshold or shorten the gap. If a single burst splits across groups, try the opposite. Bulbul regroups the photos without rescanning the folder.

- **Focus scores** range from 0 to 100. If a photo contains several birds, Bulbul scores the area around the bird it detected with the highest confidence. Photos with no detected bird have no score.
- **The crown** marks the photo with the highest score in the group. It may move as more scores come in.
- **The magnifier** appears on hover by default so you can inspect eyes and feathers. If you turn off **Hover magnifier** under **Settings → Interaction** (设置 → 交互 → 悬停放大镜), press and hold or drag with the left mouse button to magnify. Release to close.

### Bird identification and species counts

- Under **View options** (显示选项), enable **Show bird detection boxes** (显示鸟种检测框). Green indicates species confidence of at least 85%, orange indicates 50% to under 85%, and yellow marks a bird without a species label. Identification confidence and focus score measure different things.
- Choose the shooting location under **Region** (地区) to reclassify detected birds using local species distributions. If you haven't set a region when analysis first runs, Bulbul uses a reference area in central China.
- Open **Species statistics** (鸟种统计) to see how many photos feature each species. A species counts once per photo when identification confidence reaches 85%. Photos with detected birds but no species meeting that threshold appear under **Unidentified** (未识别).

### Navigation and shortcuts

Click the folder path at the top left to copy it. Use **View options** on the right to toggle the photo information overlay, RGB histogram, group highlighting, and dark theme. When the overlay is off, hover to see aperture, shutter speed, ISO, and other available details. Right-click a photo to open the original or show it in your file manager.

| Action | Shortcut or mouse control |
| --- | --- |
| Open or switch folders | `Ctrl+O` |
| Scroll vertically | Mouse wheel |
| Previous / next group | `←` / `→`, `A` / `D`, or `W` / `S` |
| Select or deselect a photo | Click it or hover and press Space |
| Select the entire current group and keep other picks | `Ctrl+A` |
| Clear all selections | `Q` or `Esc` |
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
