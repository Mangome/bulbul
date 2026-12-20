---
name: qa-plan
description: "确定测试范围并编写测试用例，创建QA测试会话。当用户要求编写测试用例、制定测试计划、开始测试、需要测试某个功能时触发此 skill。包括但不限于：'帮我测试一下XX功能'、'写一下这个模块的用例'、'开始测试'、'制定测试计划'。即使用户没有明确说'测试计划'，只要意图是要开始一轮功能测试，都应触发。"
---
> qa-skill-creator 模板版本: v2（生成 20261220）


## 项目上下文

- Bulbul 面向观鸟摄影师，要求高频浏览、原片安全、选择与导出一致。业务依据见 PRODUCT.md、DESIGN.md、AGENTS.md:19–54 与 openspec/specs/。以实际命令和事件核对历史方案。
- npm、React 18、TypeScript、Vite、Tauri 2、Rust 与 ONNX Runtime 见 package.json:7–38、src-tauri/Cargo.toml:18–38。使用 package-lock.json 和 src-tauri/Cargo.lock。开发入口见 vite.config.ts:17–19，默认 http://127.0.0.1:5180，前端服务本身没有桌面命令。
- src/App.tsx:32–34 按窗口标签选择欢迎页或主窗口。src-tauri/src/lib.rs:19–23、79 起提供日志和 IPC 注册，src-tauri/src/commands/process_commands.rs:59、847、914 处理目录、重分组与地域重分类。没有独立业务 HTTP 服务、登录流程或产品命令行。设置路径见 src/stores/settingsStorage.ts。
- test 通道使用 vitest.config.ts:6–7 的 jsdom 及 Rust 模块内测试。cli 通道验证构建及规范工具。ui 通道区分真实 Tauri 窗口与浏览器 IPC 替身。打包流程见 .github/workflows/release.yml:14–25，测试禁止运行发布和打标签命令。
- 可用夹具见 src-tauri/src/commands/export_commands.rs 的临时目录测试和 src-tauri/src/core/bird_detection.rs 的显式实拍用例。使用公开 NEF、普通横竖图的独立副本，在专用目录制造同名冲突。不覆盖源文件，不清理用户缓存，不实际安装更新。监测 processing-progress、focus-score-update、export-progress 和文件字节。

## 固定流程

1. 扫描 `testcase/sessions/active/` 下的已有会话，列出所有活跃会话供用户参考（支持多个并行活跃会话，不再强制先归档）
2. **读取 `testcase/memory.json`**（配置）与 `testcase/tips.json`（经验，存在则读取相关条目）；如果存在 `knowledge.md`，按需查阅与范围相关的条目
3. 收集测试范围 —— **已在 memory 或项目上下文中的信息直接使用，不再询问用户**；只询问确实缺失且无法从代码判断的信息（如本轮想覆盖的业务优先级）
4. **阅读项目中与测试范围相关的代码**，理解被测功能的实际行为（路由、参数、副作用、错误码），把预期结果建立在代码事实上
5. **检查测试依赖是否齐备** —— 根据对被测功能的理解，识别执行所必需的依赖项（测试样本数据、测试账号、特定环境配置、外部服务可用性），并对照项目上下文核实。存在明确缺失时向用户说明缺失项并询问如何补全；没有缺失直接进入下一步
6. 生成会话 ID（格式 `{yyyymmdd}-{slug}`），创建目录 `testcase/sessions/active/{会话ID}/`
7. 创建 session.json（status: planning，字段名按 session.json 规范 snake_case），`testcases` 字段在编写用例后填入
8. 编写 testcases.md（只包含用例定义与必填段落：覆盖矩阵、前置与夹具、用例概览，不包含状态）
9. 将所有用例的初始状态写入 session.json 的 `testcases` 字段（均为 `{ "status": "待执行" }`）
10. 展示用例与覆盖矩阵，等待用户确认（**确认前不做任何其他操作**）；若用户已预授权（如 goal 指令一次性授权），可视为确认，但必须在 session.json 写 `confirmed_by` 与依据
11. 确认后更新 session.json 的 status 为 confirmed；落盘后运行 `python testcase/scripts/qa_validate.py <session_dir>`（无 ERROR）
12. **将本次会话中用户提供的、可跨会话复用的配置写入 memory.json**（仅配置项，合并写入，遵守体积/禁止项约束；不写 tips.json / knowledge.md）—— 写入前告知用户将保存哪些信息

## 用例编写要求

每轮依据需求和差异定义覆盖矩阵。testcases.md 按顺序包含「覆盖矩阵」「前置与夹具」「用例概览」和逐条「TC-001 标题」二级标题。概览表列为 编号 | 用例 | 通道 | 依赖 | 互斥。详情以加粗标签逐项写测试通道、前置条件、依赖用例、互斥用例、步骤、预期结果。依赖输出要明确先后，互斥关系双向对称，逐个编号，禁用范围或“全部”。无约束写 -。同一浏览器页面的用例必须串行。

- ui 标明窗口尺寸、输入方式、照片方向与张数。例：1280×800 加载 12 张同组图，按 Z，向下滚动，按 C 再按左键。断言左右帧号分别为 1 和 12，取景不跳，选择未变。另列同名导出、取消、失败重试和换目录隔离。
- test 写具体命令和断言。例如 npx vitest run src/hooks/useImageLoader.test.ts 检查失败数为零。cli 使用 npm run build，检查退出码 0 及入口产物。列出独立临时目录、前后文件核对和清理责任。
- session.json 使用 session_id、scope、status、created_at、environment、testcases，done 补 finished_at。用例编号与概览一一对应。状态依次为 planning、confirmed、testing、done。

## 通用规则

中文输出，使用项目根相对路径。优先读取 testcase/memory.json，custom 不超过 20 键且文件不超过 2 KB，只存稳定配置，不写密钥、日期键、临时路径或实测结论。tips.json 只由 qa-verify 确认后写入。
testcases.md 只写定义，session.json 的 testcases 保存纯文本状态。每条用例执行后立即更新，状态限待执行、通过、失败、待复测、跳过、阻塞。待执行外必须有 actualResult 与证据。仅失败、待复测、跳过、阻塞必须写非空 errorDescription。失败记录只描述现象，复测保留 attempts。默认串行，只有授权并行时才按依赖互斥调度并记录 execution.schedule。同一浏览器页面的用例必须串行。失败与待复测保留 testing，跳过或阻塞必须单独披露。
