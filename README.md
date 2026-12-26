<div align="center">
  <img src="https://github.com/user-attachments/assets/799992f4-42de-41a7-85bd-f9509319dbe6" alt="Bulbul Logo" width="128" height="128">
</div>

# Bulbul - RAW 图像快速选片

[![Tauri](https://img.shields.io/badge/Tauri-2-blue?logo=tauri)](https://tauri.app)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react)](https://react.dev)
[![Rust](https://img.shields.io/badge/Rust-stable-CE422B?logo=rust)](https://www.rust-lang.org)

[English](README_EN.md) · [下载安装包](#下载安装)

**连拍一时爽，选片一直爽！**

Bulbul 是为观鸟摄影师设计的桌面选片工具。它把连拍照片按拍摄时间和画面相似度分组，可同步放大整组照片，固定一张逐帧对比，再跨组复核并批量导出原片。

![Bulbul 选片界面，展示连拍照片和分组胶片条](https://github.com/user-attachments/assets/01c337d0-4cf2-4a1e-b64b-c496ade316aa)

## 下载安装

可从国内镜像下载已同步的最新正式版。如果镜像还没同步或下载失败，请在 [GitHub Releases](https://github.com/Mangome/bulbul/releases) 的 **Assets** 中选择对应的安装包。

- **Windows x64** [下载安装包（.msi）](https://bulbul-releases-1317922524.cos.ap-guangzhou.myqcloud.com/releases/latest/bulbul-x64.msi)，双击运行安装程序。
- **macOS（Apple Silicon）** [下载安装包（.dmg）](https://bulbul-releases-1317922524.cos.ap-guangzhou.myqcloud.com/releases/latest/bulbul-aarch64.dmg)，打开后将 Bulbul 拖入「应用程序」。

进入主窗口后，Bulbul 会优先从国内镜像检查更新，镜像无法连接时会尝试 GitHub。也可以在 **设置 → 版本更新** 中手动检查、下载并安装。若下载中断，可通过上方链接手动安装。

## 开始选片

1. **打开文件夹**。首次启动时在系统对话框中选择照片文件夹。以后启动会重开上次成功加载的目录，不恢复上次的入选标记。可拖入文件夹或按 `Ctrl+O` 切换。只扫描当前目录，不进入子目录。
2. **浏览连拍**。在底部胶片条切组，或点左下角的组号打开「分组总览」。窄窗口下组号在左上角。滚动查看长组，点击照片切换入选。鸟类检测和评分会在本机后台继续。
3. **固定参照**。用方向键把边角标记移到想比较的照片，按 `C`。左图固定，方向键和底部胶片条只换右图。点击图钉交换两张，勾选按钮可分别选片。要对照首尾帧，固定首帧后点胶片条最后一张。
4. **复核并导出**。打开「已选」，点照片回到原组，点勾取消入选。「更多操作 → 清空已选」需确认。点击「导出」并选择目录，遇到同名文件会追加 `_1`、`_2` 等后缀。导出保留入选标记，部分失败可仅重试失败项。

### 分组与合焦评分

在 **设置 → 分组参数** 中调整相似度（50%–100%，默认 90%）和时间间隔（1–120 秒，默认 10 秒）。不同动作被合并时，可以提高相似度阈值或缩短时间间隔。一次连拍被拆成多组时，可以反向调整。修改后自动重新分组，无需重新扫描。

- **合焦评分** 范围为 0–100 分。画面中有多只鸟时，Bulbul 对检测置信度最高的那只鸟所在的区域评分。没有检测到鸟的照片不显示分数。
- **取景标记** 标出组内合焦评分最高的照片。标记会随后台评分更新。
- **同步放大** 将指针放在细节上按 `Z`，或点底部放大镜。没有手动指定位置时，优先恢复上次取景，首次放大按鸟眼、鸟框中心、画面中央的顺序定位。也可以在照片上双指捏合。点按或拖动底部取景框调整位置，移开指针后位置不变。整组能放进一屏时可双指平移，长组保留纵向滚动。
- **对齐鸟眼（可选）** [安装本地模型](docs/bird-eye.md)后，将指针停在照片上，核对绿色方框是否对准鸟眼。点击眼睛按钮或按 `E` 放大 4 倍，比较同一连拍的眼周清晰度。「查看选项」可开启自动对齐。多鸟或眼睛不清楚时可用 `Z` 手动定位。眼周评分不改变整鸟合焦排名。

### 鸟种识别与统计

- 在 **更多操作 → 设置** 中开启「鸟种检测框」。绿色框表示鸟种识别置信度达到 85%，橙色框表示达到 50% 但低于 85%，黄色框仅标出鸟的位置。识别置信度与合焦评分是两个独立指标。
- 在 **更多操作 → 鸟种统计 → 拍摄地域** 切换识别范围。首次使用默认选「中国」，优先考虑国内常见鸟种。选定省份后还会参考当地分布。选择「全球」可关闭地域加权，已保存的地域会保留。切换地域只重算鸟名，保留检测框和合焦分数。
- **鸟种统计** 按照片总数排列鸟种，同时列出各鸟种的已选张数。宽窗口下，点目录旁的鸟名就能打开统计。识别置信度达到 85% 才计入，同一张照片中的同种鸟只计一次。有检测框但没有鸟种达到阈值的照片归入「未识别」。
- 点击鸟种或「未识别」可定位到对应的首张照片。缩略图取自这张照片的鸟类检测区域，定位时会保留已有选片。

### 浏览与快捷键

点左上角的目录名可复制完整路径。「更多操作」中可以切换外观、查看鸟种统计或进入设置。照片信息、检测框和直方图可在设置里独立开关。右键点击照片可查看原图或在文件管理器中定位。

| 操作 | 快捷键或鼠标操作 |
| --- | --- |
| 打开或切换文件夹 | `Ctrl+O` |
| 纵向浏览 | 鼠标滚轮 |
| 上一组 / 下一组 | `A` / `D` 或 `W` / `S` |
| 移动当前帧或切换对比右图 | 方向键 |
| 入选当前帧或对比右图 | 空格 |
| 双图对比 / 同步放大 / 照片信息 | `C` / `Z` / `I` |
| 对齐鸟眼（已定位时） | `E` |
| 单张查看 / 返回连拍 | `F` |
| 全选当前组，保留其他组的选择 | `Ctrl+A` |
| 撤销选片 | `Ctrl+Z` |
| 还原缩放，再返回连拍 | `Esc` |
| 导出选中照片 | `Ctrl+E` |
| 查看快捷键 | `?` |

在 macOS 上，以上组合键可用 `⌘` 代替 `Ctrl`。

### 缓存管理

再次打开同一文件夹时，Bulbul 会复用缓存的预览和分析结果。在 **设置 → 缓存管理** 中可以查看占用空间、重新处理当前目录或清理缓存。清理后会重新处理当前打开的目录，原片保持不变。

## 支持的图片格式

Bulbul 从 RAW 文件中提取内嵌 JPEG 用于预览。如果文件缺少可读取的内嵌 JPEG，即使扩展名在下表中，也可能无法预览。

### RAW 格式

| 格式 | 厂商 | 已验证 |
| --- | --- | --- |
| NEF | Nikon | ✅ |
| CR2 | Canon | ✅ |
| CR3 | Canon | ✅ |
| ARW | Sony | ✅ |
| DNG | Adobe | ✅ |
| RAF | Fujifilm | ✅ |
| ORF | Olympus | ✅ |
| RW2 | Panasonic | ✅ |
| PEF | Pentax | 待验证 |

### 普通图片

| 格式 | EXIF 读取 |
| --- | --- |
| JPG / JPEG | 支持 |
| PNG | 不读取 |
| TIFF / TIF | 支持 |
| WebP | 尝试读取 |

## 开发指南

建议沿用 [发布工作流](.github/workflows/release.yml) 中的 Node.js 22、npm 和 [Rust stable](https://rustup.rs)。当前锁定的 `image` 和 `ort` 依赖要求 Rust 1.88 或更高版本。请先按 [Tauri 2 环境准备指南](https://v2.tauri.app/start/prerequisites/) 安装系统依赖。

在仓库根目录运行以下命令启动桌面应用。

```bash
npm ci
npm run tauri dev
```

Tauri 会自动启动 Vite。单独运行 `npm run dev` 只启动前端服务，文件夹选择、图像处理和导出需要桌面环境。

| 任务 | 命令 |
| --- | --- |
| TypeScript 类型检查 | `npx tsc --noEmit` |
| 前端测试 | `npx vitest run` |
| 单个前端测试文件 | `npx vitest run src/hooks/useImageLoader.test.ts` |
| Rust 编译检查 | `cargo check --manifest-path src-tauri/Cargo.toml` |
| Rust 测试 | `cargo test --manifest-path src-tauri/Cargo.toml` |
| 合焦评分测试 | `cargo test --manifest-path src-tauri/Cargo.toml focus_score` |
| 构建前端 | `npm run build` |
| 构建桌面程序，跳过打包 | `npm run tauri -- build --no-bundle` |
| 构建桌面安装包 | `npm run tauri build` |

## 技术栈与致谢

- 前端使用 React 18、TypeScript、Zustand、Canvas 2D 和 Vite 6。
- 后端使用 Tauri 2 和 Rust，通过 pHash 比较画面相似度，使用拉普拉斯方差评估局部清晰度。
- 中国鸟种权重来自康奈尔大学鸟类学实验室的 [eBird 观测数据](https://doi.org/10.15468/aomfnb)（经 GBIF，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)）。[国内实测与计算方法](docs/bird-identification.md)。
- 鸟类检测使用 [YOLOv8s](https://github.com/ultralytics/ultralytics)，鸟种分类使用来自 [osea_mobile](https://github.com/sun-jiao/osea_mobile)（GPL-3.0）的 ResNet34 模型。模型和物种数据位于 [src-tauri/resources/models](src-tauri/resources/models/)。

## 许可证

[GPL-3.0](LICENSE)
