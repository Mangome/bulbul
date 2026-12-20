---
name: qa-run
description: "执行测试用例，支持首次执行和复测。根据用例的测试通道自动选择可用的执行工具，记录通过/失败结果。当用户要求执行测试、跑测试、运行用例、复测、重新测试失败用例时触发。包括但不限于：'执行测试'、'跑一下用例'、'开始跑测试'、'复测一下'、'重新测试失败的'、'retest'。只要用户意图是执行或复测测试用例，都应触发此 skill。"
---
> qa-skill-creator 模板版本: v2（生成 20261220）


## 项目上下文

- Bulbul 面向观鸟摄影师，要求高频浏览、原片安全、选择与导出一致。业务依据见 PRODUCT.md、DESIGN.md、AGENTS.md:19–54 与 openspec/specs/。以实际命令和事件核对历史方案。
- npm、React 18、TypeScript、Vite、Tauri 2、Rust 与 ONNX Runtime 见 package.json:7–38、src-tauri/Cargo.toml:18–38。使用 package-lock.json 和 src-tauri/Cargo.lock。开发入口见 vite.config.ts:17–19，默认 http://127.0.0.1:5180，前端服务本身没有桌面命令。
- src/App.tsx:32–34 按窗口标签选择欢迎页或主窗口。src-tauri/src/lib.rs:19–23、79 起提供日志和 IPC 注册，src-tauri/src/commands/process_commands.rs:59、847、914 处理目录、重分组与地域重分类。没有独立业务 HTTP 服务、登录流程或产品命令行。设置路径见 src/stores/settingsStorage.ts。
- test 通道使用 vitest.config.ts:6–7 的 jsdom 及 Rust 模块内测试。cli 通道验证构建及规范工具。ui 通道区分真实 Tauri 窗口与浏览器 IPC 替身。打包流程见 .github/workflows/release.yml:14–25，测试禁止运行发布和打标签命令。
- 可用夹具见 src-tauri/src/commands/export_commands.rs 的临时目录测试和 src-tauri/src/core/bird_detection.rs 的显式实拍用例。使用公开 NEF、普通横竖图的独立副本，在专用目录制造同名冲突。不覆盖源文件，不清理用户缓存，不实际安装更新。监测 processing-progress、focus-score-update、export-progress 和文件字节。

## 固定流程

1. **定位目标会话**：
   - 扫描 `testcase/sessions/active/` 下的所有会话目录
   - 只有一个活跃会话 → 直接使用
   - 多个活跃会话 → 列出所有会话（ID、scope、status），让用户确认要执行哪个
   - 没有活跃会话 → 提示用户先通过 qa-plan 创建会话
2. 读取目标会话的 session.json，检查 status 为 confirmed 或 testing
3. **读取 `testcase/memory.json`**（配置）与 `testcase/tips.json`（经验，相关条目在本轮计划中引用），用于命令中的变量替换
4. 更新目标会话的 session.json 的 status 为 testing
5. 从 session.json 的 `testcases` 字段筛选用例：
   - 跳过状态为"通过"的用例
   - 执行所有"待执行"、"失败"、"待复测"的用例（`跳过`/`阻塞` 默认不执行，用户要求时重试）
   - 如果所有用例均为"通过"，告知用户无需执行
6. **能力探测与降级**（见「执行能力与降级」）：逐通道探测工具可用性，确定本轮实际使用的工具，缺失项按降级链处理，全部不可用的通道标记为阻塞
7. 按下方命令准备环境和隔离夹具。
   - 环境准备必须包含数据安全前置（若测试环境与正式侧共享存储，造数显式限定测试侧并记录清理方式）与端口/进程检查（不复用未知进程，记录实际地址）
8. 依赖分析与调度规划：
   - 读取 testcases.md 中每条用例的"依赖用例"和"互斥用例"字段，构建依赖图与互斥关系
   - **默认按用例编号串行执行**（受依赖/互斥约束）
   - 若环境支持并行且用户同意：可按拓扑分层 + 互斥拆槽并行（并行上限取 `custom.maxParallel`，默认 5），并把实际调度写入 session.json 的 `execution.schedule`；未并行时在汇总中注明「串行执行」
9. 按调度计划执行用例：
   - 串行：按用例编号顺序逐个执行，前一个完成后再启动下一个
   - 并行（仅当第 8 步启用）：同一批动作内启动槽内执行单元，层间等待当前层全部完成
   - **状态更新**：每条用例执行后（并行时组内完成后）更新 session.json 的 status、actualResult、errorDescription；曾经失败后复测通过必须保留 `attempts`（禁止直接覆写为通过）；`跳过`/`阻塞` 必须写 errorDescription
10. 关闭本次实例，核对原片字节，清理专用夹具。
11. 输出汇总（从 session.json 的 `testcases` 字段统计各状态数量），并注明本轮使用的工具、降级与串行/并行情况
12. 更新目标会话的 session.json 的 status（全通过 → done 并写 `finished_at`；有失败/待复测 → 保持 testing）；运行 `python testcase/scripts/qa_validate.py <session_dir>` 修复 ERROR；**done 后提示用户执行 qa-archive 归档**
按每条用例的测试通道选择工具。单条失败后先保留历史，再修复复测。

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

中文输出，使用项目根相对路径。优先读取 testcase/memory.json，custom 不超过 20 键且文件不超过 2 KB，只存稳定配置，不写密钥、日期键、临时路径或实测结论。tips.json 只由 qa-verify 确认后写入。
testcases.md 只写定义，session.json 的 testcases 保存纯文本状态。每条用例执行后立即更新，状态限待执行、通过、失败、待复测、跳过、阻塞。待执行外必须有 actualResult 与证据。仅失败、待复测、跳过、阻塞必须写非空 errorDescription。失败记录只描述现象，复测保留 attempts。默认串行，只有授权并行时才按依赖互斥调度并记录 execution.schedule。同一浏览器页面的用例必须串行。失败与待复测保留 testing，跳过或阻塞必须单独披露。
