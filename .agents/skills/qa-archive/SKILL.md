---
name: qa-archive
description: "归档当前的QA测试会话，将活跃会话移动到归档目录并生成测试结果摘要。当用户要求归档测试、结束测试、测试结束时触发。包括但不限于：'归档测试'、'测试结束了'、'归档一下'。只要用户意图是结束当前测试会话并保存记录，都应触发此 skill。"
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
   - 扫描 `testcase/sessions/active/` 下的所有会话目录；若存在 `status=done` 的会话，列出并提示用户可批量归档
   - 只有一个活跃会话 → 直接使用
   - 多个活跃会话 → 列出所有会话（ID、scope、status），让用户确认要归档哪个
   - 没有活跃会话 → 提示用户没有可归档的会话
2. 读取目标会话的 session.json 和 testcases.md
3. **归档前校验**：运行 `python testcase/scripts/qa_validate.py <session_dir>`；有 ERROR 先修复（或用户明确同意后仍归档）。检查：`status=done`、`finished_at` 非空、通过用例有非空 actualResult、无空 errorDescription、md 与 json 用例编号集合一致、evidence 路径为相对会话内的有效路径；清理会话目录内 `__pycache__` 等无用产物
4. 从 session.json 的 `testcases` 字段统计各状态数量，展示测试结果摘要（用户已明确要求归档，无需再确认，直接执行）
5. 将目标会话目录从 `testcase/sessions/active/{yyyymmdd}-{slug}/` 移动到 `testcase/sessions/archive/{yyyymmdd}-{slug}/`
6. 输出归档路径和结果摘要




## 通用规则

中文输出，使用项目根相对路径。优先读取 testcase/memory.json，custom 不超过 20 键且文件不超过 2 KB，只存稳定配置，不写密钥、日期键、临时路径或实测结论。tips.json 只由 qa-verify 确认后写入。
testcases.md 只写定义，session.json 的 testcases 保存纯文本状态。每条用例执行后立即更新，状态限待执行、通过、失败、待复测、跳过、阻塞。待执行外必须有 actualResult 与证据。仅失败、待复测、跳过、阻塞必须写非空 errorDescription。失败记录只描述现象，复测保留 attempts。默认串行，只有授权并行时才按依赖互斥调度并记录 execution.schedule。同一浏览器页面的用例必须串行。失败与待复测保留 testing，跳过或阻塞必须单独披露。
