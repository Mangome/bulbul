---
name: qa-verify
description: "快速验证被测系统的某个具体行为，用于日常调试测试（不需要正式编写用例）。当用户想快速确认某个功能是否正常、某个接口返回什么、排查某个现象，且没有要求编写用例或执行正式测试时触发。触发词包括：'验证一下'、'试试'、'调试'、'确认XX是否正常/可用'、'帮我看看XX'、'排查XX现象'。当用户意图是编写用例/制定测试计划/开始一轮正式测试时，转 qa-plan；意图是执行/复测已有用例时，转 qa-run；意图是归档测试时，转 qa-archive。关键分界：用户只是口头点名一个具体行为想立即知道结果，而不是要一轮完整的测试流程。"
---
> qa-skill-creator 模板版本: v2（生成 20261220）


## 项目上下文

- Bulbul 面向观鸟摄影师，要求高频浏览、原片安全、选择与导出一致。业务依据见 PRODUCT.md、DESIGN.md、AGENTS.md:19–54 与 openspec/specs/。以实际命令和事件核对历史方案。
- npm、React 18、TypeScript、Vite、Tauri 2、Rust 与 ONNX Runtime 见 package.json:7–38、src-tauri/Cargo.toml:18–38。使用 package-lock.json 和 src-tauri/Cargo.lock。开发入口见 vite.config.ts:17–19，默认 http://127.0.0.1:5180，前端服务本身没有桌面命令。
- src/App.tsx:32–34 按窗口标签选择欢迎页或主窗口。src-tauri/src/lib.rs:19–23、79 起提供日志和 IPC 注册，src-tauri/src/commands/process_commands.rs:59、847、914 处理目录、重分组与地域重分类。没有独立业务 HTTP 服务、登录流程或产品命令行。设置路径见 src/stores/settingsStorage.ts。
- test 通道使用 vitest.config.ts:6–7 的 jsdom 及 Rust 模块内测试。cli 通道验证构建及规范工具。ui 通道区分真实 Tauri 窗口与浏览器 IPC 替身。打包流程见 .github/workflows/release.yml:14–25，测试禁止运行发布和打标签命令。
- 可用夹具见 src-tauri/src/commands/export_commands.rs 的临时目录测试和 src-tauri/src/core/bird_detection.rs 的显式实拍用例。使用公开 NEF、普通横竖图的独立副本，在专用目录制造同名冲突。不覆盖源文件，不清理用户缓存，不实际安装更新。监测 processing-progress、focus-score-update、export-progress 和文件字节。

## 固定流程

1. 读取 `testcase/memory.json`（配置）与 `testcase/tips.json`（经验；存在则加载；不存在则按项目上下文中的默认值继续）
2. 展示相关 tips（见「tips 经验复用」）
3. 解析验证目标（见「目标解析」）
4. 推导验证点：阅读与被测目标相关的代码，或参考 项目上下文中的窗口与命令表，推导最小验证路径（一条命令能验证的不要拆两条）
5. **能力探测**：确认该验证点所需工具可用（缺失时按降级链处理）；同时探测目标服务是否可达（确认窗口或 Vite 入口可达）。缺失时**报一句缺失项即可，不等用户补全**，能降级就降级继续
6. 串行执行验证点（**当前执行者 直接执行，不启动子任务或并行执行单元**）：按下方执行通道与命令参考运行
7. 输出结论（见「结论输出」）
8. 收尾：草拟 tip 请求确认后写入 `testcase/tips.json`；用户要求留档时追加 `testcase/debug-notes.md`

### 目标解析

- **目标明确**（用户点名了具体行为，如"验证删除 XX 返回 409"）→ 直接推导验证点并执行，**不等待确认**
- **目标模糊**（如"帮我看看这个功能正不正常"）→ 先展示推导出的验证点清单（1-3 行），**等用户确认后再执行**

### 验证点推导

- **核心验证点**：用户点名的断言必跑
- **关联验证点**：只列在结论末尾的"可继续验证"清单（如"解绑后删除应成功"），**不主动执行**，等用户点头
- 优先复用 memory 中的现成测试资产（测试账号、已创建的资源 ID 等），避免重复造数据
- 一条验证 = 一次命令执行，能合并的合并

### 结论输出

- 每个验证点给一行结论：**预期 vs 实际**
- **失败时只报现象**：实际返回/输出关键字段 + 必要日志摘录，**不推测原因、不点名代码文件、不自动深挖**。下一步方向由用户指示
- 不自动重试、不自动改数据、不自动重启服务
- 结论末尾列出"可继续验证"的关联点（如有）
- 若发生了通道降级，注明降级到哪一级及未覆盖的部分

### tips 经验复用

- `testcase/tips.json` 存经验条目：`{"tag": "凭证", "tip": "删除被引用的资源返回 409，需先解绑"}`（tag 为功能关键词，tip ≤ 120 字）
- **执行前**：用目标中的功能词匹配 `tips[].tag`，命中的全部展示；无命中则展示最近 3 条
- **执行后**：若本次调试发现了可复用的坑或手法，草拟成 tip 条目（tag + tip 一句话），展示给用户确认；用户说"记"才追加到 `testcase/tips.json`（保留已有条目，追加前相似去重；被推翻的旧条删除/改写；总数 ≤ 30），说"不记"则丢弃。用户未确认不写入
- 只由 qa-verify 写入；qa-plan / qa-run / qa-archive 只读不写

### 留档

- 默认**不留痕**，结论只输出到对话
- 用户明确说"记录/留档/记一下"时，追加到 `testcase/debug-notes.md`：时间 + 验证目标 + 结论 + 本次新增 tips

## 能力探测与降级

先检查 memory.json 的 custom 配置覆盖，再在项目根用 Get-Command 或 command -v 探测 node、npm、cargo、python、openspec、playwright-cli，记录版本、实际地址与是否已占用。先使用锁文件对应的已安装依赖，缺失时在干净工作区执行 npm ci。找不到工具时按下表降级并记录差异。仍不可执行则标为阻塞，写明缺失项并继续独立用例。

|通道|首选|降级|验收及清理|
|---|---|---|---|
|test|项目本地 Vitest 与 Cargo|本地 Vitest 入口 node node_modules/vitest/vitest.mjs run、可用的 Rust 工具链|检查退出码、失败数和忽略原因，临时目录随测试释放|
|cli|npm run build、openspec|直接执行本地 tsc 与 vite build，规范工具不可用标阻塞|核对类型结果、dist/index.html 与严格校验，禁止发布|
|ui|本机 Tauri、项目交互脚本|系统浏览器自动化或逐步人工操作，组件测试仅补充|检查窗口、选中标记、截图和实际导出文件，替身不能证明原生 IPC，关闭本轮进程|


## 执行通道与命令参考

- test 全量依次执行 `npx vitest run`、`cargo check --manifest-path src-tauri/Cargo.toml`、`cargo test --manifest-path src-tauri/Cargo.toml`。要覆盖实拍模型，设置 BULBUL_TEST_NEF 为公开 NEF 的绝对路径，使用 `cargo test --manifest-path src-tauri/Cargo.toml -- --include-ignored --nocapture`，核对实际解码、检测输出及 ignored 数量。
- cli 执行 `npm run build` 和 `openspec validate --all --strict`，分别记录当前变更与已有规范差异，构建成功不等于交互通过。
- ui 在空闲端口使用 `npm run tauri dev`，确认欢迎页可见，选择临时照片目录，核对分组与原片副本，记录事件进度与目标目录文件名。单独的 `npm run dev` 只启动 Vite，用 `curl -fsS http://127.0.0.1:5180/` 检查页面入口。任何同一浏览器页面的用例必须串行。
- ui 自动回归使用 `node testcase/scripts/interaction.mjs` 启动临时 Vite、模拟 IPC、测试连拍和导出异常。依赖 Playwright 或 Playwright CLI 的 Chromium 引擎，缺少时运行 `npm install --prefix temp/qa-tools playwright`。Windows 默认使用 Edge，可设置 QA_BROWSER 选择已安装通道。测试截图仅保存在 temp/qa，不提交真实照片。
- ui 真实 Windows 回归先执行 `cargo build --manifest-path src-tauri/Cargo.toml`，再运行 `node testcase/scripts/desktop.mjs`。在 BULBUL_QA_SAMPLES 指定的目录（默认 temp/qa）准备可公开使用的横版 bird0.jpg（无 EXIF）、不同内容的竖版 bird1.jpg 与 nikon.NEF。BULBUL_TEST_NEF 可覆盖 NEF 路径。脚本独占 127.0.0.1 的 5180 端口，在临时目录复制 12 帧及混合样本，使用真实 Tauri 窗口和导出命令，退出后释放临时目录。系统选择框、MacBook 实机手势另行验证。
- 启动前核实数据目录及端口，不能复用未知进程或共享造数目录。结束时关闭本轮启动的实例，释放监听和临时资源，只清理本轮创建并核对过的目录。

## 通用规则

中文输出，路径相对项目根，最多五个核心验证点，串行执行，优先读取 memory.json，同一浏览器页面的用例必须串行。目标明确直接跑、目标模糊先确认，失败只报现象不深挖。
