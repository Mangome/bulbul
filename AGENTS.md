# Bulbul 开发指南

本文件适用于整个仓库。Bulbul 是面向观鸟摄影师的桌面选片工具，用于快速比对大量连拍照片。改动时优先保持浏览流畅、原片安全，以及分组、选中状态和导出结果的一致性。

## 按任务定位代码

前端使用 React 18、TypeScript、Zustand 和 Canvas 2D，后端使用 Tauri 2 和 Rust。两端通过命令和事件通信。

| 任务 | 从这里开始 |
| --- | --- |
| 打开目录和窗口切换 | `src/App.tsx` 按窗口标签渲染 `src/windows/` 下的页面。`WelcomePage` 支持选择或拖入目录。`open_main_window` 将路径写入 Rust 的 `SessionState`，`MainPage` 通过 `get_current_folder` 读取。 |
| 扫描与分组 | 从 `src/hooks/useProcessing.ts` 经 `src/services/processService.ts` 到 `src-tauri/src/commands/process_commands.rs`。只扫描当前目录，按拍摄时间和文件名排序，结合 pHash 相似度与时间间隔分组。 |
| 图片格式和预览 | `src-tauri/src/core/raw_parser.rs` 定义扩展名、`ImageExtractor` 和 `get_extractor`。新增格式时同步这三处。`raw_processor.rs` 处理 RAW 内嵌预览和普通图片，生成缩略图、中图和 RGB 直方图。 |
| 鸟类分析 | `src-tauri/src/core/` 下的 `bird_detection.rs`、`bird_classification.rs`、`geo_filter.rs` 和 `focus_score.rs` 负责检测、分类、地域过滤和合焦评分。模型和物种数据随 `src-tauri/resources/models/` 打包。统计逻辑在 `src/utils/speciesStats.ts`。 |
| 浏览与选片 | `src/windows/MainPage.tsx` 组织画布、导航栏、胶片条和面板。`src/components/canvas/` 负责滚动、放大镜、检测框和选中反馈。改快捷键时同时检查 `src/hooks/useKeyboard.ts` 和 `InfiniteCanvas.tsx`。 |
| 批量导出 | `src/services/exportService.ts` 将跨组选择的 hash 交给 `src-tauri/src/commands/export_commands.rs`。按会话映射复制源文件，同名追加编号，逐项发送 `export-progress`，保留部分失败的明细。 |
| 应用更新 | 主窗口通过 `src/hooks/useAutoUpdateCheck.ts` 检查更新。`src/services/updaterService.ts` 负责下载和安装，更新源和打包资源在 `src-tauri/tauri.conf.json` 中配置。 |

## 跨端约定

- 新增命令时检查 `src-tauri/src/commands/mod.rs` 和 `src-tauri/src/lib.rs` 的 `generate_handler!`。同步 Rust 数据模型、`src/types/index.ts`、`src/services/` 和调用方。命令名用 `snake_case`，前端参数和常规载荷字段用 `camelCase`。枚举按 Serde 定义核对，例如 `focus_scoring` 和 `BirdRegion`。
- `useProcessing` 从 `process_folder` 的返回值读取 `GroupResult`。用 `processing-progress` 展示进度，避免再从 `processing-completed` 重复写入分组。后台 `focus_scoring` 期间保持画布可用。
- 后台对置信度最高的鸟框做 Laplacian 合焦评分，范围为 0–100。未检测到鸟时保留 `null` 和 `Undetected`。逐帧结果与组内融合结果都可能触发 `focus-score-update`，按 hash 更新 `metadataMap` 和可见画布项。
- 调整分组参数用 `regroup` 复用已排序的 `image_infos`。切换地域用 `reclassify` 复用 `detection_cache`。修改后台任务时保留并发上限与取消检查，取出所需数据后释放 `SessionState` 的锁，再执行异步 I/O 或耗时计算。
- `get_image_url` 返回本地缓存路径，前端由 `src/services/imageService.ts` 调用 `convertFileSrc`。请求 `original` 时，RAW 文件使用内嵌 JPEG，普通图片使用原文件的副本。打开、定位或导出源文件时使用 `SessionState.hash_path_map`。

## 画布与选片

- `src/utils/layout.ts` 的 `computeVerticalGridLayout` 将各组连续排入纵向网格。`src/utils/viewport.ts` 按 Y 坐标查找可见项并计算进出差异。更新绘制状态后调用 `markDirty()`，由 `requestAnimationFrame` 按需重绘。
- `useCanvasStore.currentGroupIndex` 表示数组索引，`useAppStore.selectedGroupId` 表示分组 ID。修改导航时检查画布、顶栏和胶片条的联动。选中集由 `useSelectionStore` 维护，画布外的选择操作也要触发 `syncSelectionVisuals()`。
- `src/hooks/useImageLoader.ts` 管理共享 `ImageBitmap` 的缓存和释放。进入与离开视口时配对调用 `pinImage` 和 `unpinImage`。`CanvasImageItem.destroy()` 只清理引用。改缩略图尺寸时同步 Rust 的 `THUMBNAIL_WIDTH` 与前端的 `THUMBNAIL_PIXEL_WIDTH`。
- EXIF 方向 5–8 的显示宽高已由 Rust 交换。布局直接用元数据尺寸，绘制时检查缩略图、`Loupe.tsx` 和归一化检测框是否对齐。

## 缓存、设置与界面

- 图片标识 `hash` 来自规范化路径，用于选择、缓存和导出。感知哈希 `phash` 用于相似度计算。预览缓存与结果缓存分别在 `src-tauri/src/utils/cache.rs`、`result_cache.rs`。修改缓存结构时检查文件指纹（修改时间和大小）、旧数据兼容和 `state/session.rs` 的 `restore_from_cache`。
- 新增持久化选项时同步 `src/stores/` 下的 Zustand store、`settingsStorage.ts` 的默认值与读取逻辑、`initSettings.ts` 的初始化、快照和订阅。设置写入 Tauri AppData 下的 `bulbul/settings.json`。
- 界面改动参考 [PRODUCT.md](PRODUCT.md) 和 [DESIGN.md](DESIGN.md)，沿用中文文案、CSS Modules、`src/styles/variables.css` 与 `src/utils/motionTokens.ts`，兼顾亮暗主题和减少动态效果偏好。查需求时看 `openspec/specs/` 对应条目，历史方案与当前行为有差异时核对源码和测试。

## 开发与验证

以下命令在仓库根目录运行。发布工作流使用 Node.js 22、npm 和 Rust stable。

| 目的 | 命令 |
| --- | --- |
| 安装前端依赖 | `npm ci` |
| 启动桌面应用 | `npm run tauri dev`，会自动启动 Vite。单独执行 `npm run dev` 仅提供前端服务，端口为 5180。 |
| 前端检查与构建 | `npx tsc --noEmit` 或 `npm run build`（含类型检查和 Vite 构建） |
| 前端测试 | `npx vitest run`，单文件示例为 `npx vitest run src/hooks/useImageLoader.test.ts` |
| Rust 检查与测试 | `cargo check --manifest-path src-tauri/Cargo.toml`、`cargo test --manifest-path src-tauri/Cargo.toml`。在测试命令末尾追加 `focus_score` 可按名称筛选。 |
| 桌面打包 | `npm run tauri build` |

- 按改动范围运行相关检查。前端测试与源码同目录，使用 Vitest 和 jsdom，按需模拟 Tauri、Canvas 和浏览器 API。Rust 测试通常在模块内的 `#[cfg(test)]`，文件操作使用临时目录。
- 涉及桌面交互或跨端数据时，用小批横竖混合的 RAW 和普通图片验证相关流程。重点检查首次打开与缓存重开、后台评分时滚动、重分组后跨组选片，以及导出到已有同名文件的目录。确认原片和已有目标文件保持不变。
- 提交前检查差异，排除无关的锁文件变化、生成物和本地照片。`npm run set-version` 会改写版本号，`npm run tag` 会在询问是否打标签之前推送当前分支。仅在明确要求发布时运行发布脚本。
