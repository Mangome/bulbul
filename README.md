<div align="center">
  <img src="https://github.com/user-attachments/assets/799992f4-42de-41a7-85bd-f9509319dbe6" alt="Bulbul Logo" width="128" height="128">
</div>

# Bulbul - RAW 图像快速选片

[![Tauri](https://img.shields.io/badge/Tauri-2-blue?logo=tauri)](https://tauri.app)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react)](https://react.dev)
[![Rust](https://img.shields.io/badge/Rust-stable-CE422B?logo=rust)](https://www.rust-lang.org)

[English](README_EN.md) · [下载安装包](#下载安装)

**连拍一时爽，选片一直爽！**

Bulbul 是为观鸟摄影师设计的桌面选片工具。它把连拍照片按拍摄时间和画面相似度分组，用皇冠标出每组中合焦评分最高的一张。把鼠标移到鸟眼上查看细节，选好后就能跨组批量导出原片。

![Bulbul 选片界面，展示连拍照片和分组胶片条](https://github.com/user-attachments/assets/01c337d0-4cf2-4a1e-b64b-c496ade316aa)

## 下载安装

可从国内镜像下载已同步的最新正式版。如果镜像还没同步或下载失败，请在 [GitHub Releases](https://github.com/Mangome/bulbul/releases) 的 **Assets** 中选择对应的安装包。

- **Windows x64** [下载安装包（.msi）](https://bulbul-releases-1317922524.cos.ap-guangzhou.myqcloud.com/releases/latest/bulbul-x64.msi)，双击运行安装程序。
- **macOS（Apple Silicon）** [下载安装包（.dmg）](https://bulbul-releases-1317922524.cos.ap-guangzhou.myqcloud.com/releases/latest/bulbul-aarch64.dmg)，打开后将 Bulbul 拖入「应用程序」。

进入主窗口后，Bulbul 会优先从国内镜像检查更新，镜像无法连接时会尝试 GitHub。也可以在 **设置 → 版本更新** 中手动检查、下载并安装。若下载中断，可通过上方链接手动安装。

## 开始选片

1. **打开文件夹**。在欢迎窗口点击「选择文件夹」，或直接拖入照片文件夹。Bulbul 只扫描当前目录，不进入子目录。
2. **对比连拍**。滚动浏览照片，点击底部胶片条跳到某组，或点击顶栏中央的进度条打开「分组总览」。分组完成后即可浏览，鸟类检测和评分会在本机后台继续。
3. **选中并导出**。点击照片切换选中状态，可以跨组多选。点击顶栏「导出」并选择目标目录。Bulbul 会原样复制选中的 RAW 和普通图片，遇到同名文件会追加 `_1`、`_2` 等后缀，保留已有文件。

### 分组与合焦评分

在 **设置 → 分组参数** 中调整相似度（50%–100%，默认 90%）和时间间隔（1–120 秒，默认 10 秒）。不同动作被合并时，可以提高相似度阈值或缩短时间间隔。一次连拍被拆成多组时，可以反向调整。修改后自动重新分组，无需重新扫描。

- **合焦评分** 范围为 0–100 分。画面中有多只鸟时，Bulbul 对检测置信度最高的那只鸟所在的区域评分。没有检测到鸟的照片不显示分数。
- **皇冠** 标出组内当前得分最高的照片。随着后台评分陆续完成，皇冠可能移到另一张照片上。
- **放大镜** 默认在鼠标悬停时显示，方便检查鸟眼和羽毛细节。关闭 **设置 → 交互 → 悬停放大镜** 后，可长按或按住左键拖动查看，松开即收起。

### 鸟种识别与统计

- 在 **显示选项** 中开启「显示鸟种检测框」。绿色框表示鸟种识别置信度达到 85%，橙色框表示达到 50% 但低于 85%，黄色框仅标出鸟的位置。识别置信度与合焦评分是两个独立指标。
- 在顶栏 **地区** 中选择拍摄地点，Bulbul 会结合当地的鸟种分布，对已有检测结果重新分类。首次分析未指定地区时，默认参考中国中部的鸟种分布。
- 打开 **鸟种统计** 查看每个鸟种出现的照片数。统计只计入识别置信度达到 85% 的鸟种，同一张照片中的同种鸟只计一次。有检测框但没有鸟种达到阈值的照片归入「未识别」。

### 浏览与快捷键

点击顶栏左侧的路径可复制完整路径。右侧的 **显示选项** 可切换常驻图片信息、RGB 直方图、分组高亮和暗色主题。关闭常驻信息后，悬停仍可查看光圈、快门、ISO 等拍摄参数。右键点击照片可查看原图或在文件管理器中定位。

| 操作 | 快捷键或鼠标操作 |
| --- | --- |
| 打开或切换文件夹 | `Ctrl+O` |
| 纵向浏览 | 鼠标滚轮 |
| 上一组 / 下一组 | `←` / `→`、`A` / `D` 或 `W` / `S` |
| 选中或取消选中 | 点击照片，或悬停后按空格 |
| 全选当前组，保留其他组的选择 | `Ctrl+A` |
| 清空所有选中项 | `Q` 或 `Esc` |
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
- 鸟类检测使用 [YOLOv8s](https://github.com/ultralytics/ultralytics)，鸟种分类使用来自 [osea_mobile](https://github.com/sun-jiao/osea_mobile)（GPL-3.0）的 ResNet34 模型。模型和物种数据位于 [src-tauri/resources/models](src-tauri/resources/models/)。

## 许可证

[GPL-3.0](LICENSE)
