## MODIFIED Requirements

### Requirement: 前端目录结构

系统 SHALL 在 `src/` 下建立以下目录：`windows/`（窗口级页面）、`components/`（UI 组件，含 canvas/、panels/、dialogs/、common/、feedback/ 子目录）、`stores/`（Zustand 状态）、`hooks/`（自定义 Hooks）、`services/`（IPC 服务封装）、`types/`（TypeScript 类型）、`styles/`（样式）、`utils/`（工具函数）。

#### Scenario: 所有目录存在

- **WHEN** 查看 `src/` 目录结构
- **THEN** SHALL 存在 windows/、components/、stores/、hooks/、services/、types/、styles/、utils/ 八个顶级目录

#### Scenario: feedback 子目录存在

- **WHEN** 查看 `src/components/` 目录结构
- **THEN** SHALL 存在 canvas/、panels/、dialogs/、common/、feedback/ 五个子目录

### Requirement: CSS Module 样式方案

所有 React DOM 组件 SHALL 使用 CSS Module（`.module.css`）文件管理样式，替代内联 `styles` 对象。CSS Module 文件 SHALL 与组件文件同目录放置。

#### Scenario: 组件样式文件命名

- **WHEN** 查看组件目录
- **THEN** 每个组件 `Xxx.tsx` SHALL 有对应的 `Xxx.module.css` 文件

#### Scenario: 样式导入方式

- **WHEN** 组件需要引用样式
- **THEN** SHALL 使用 `import styles from './Xxx.module.css'` 导入，类名通过 `styles.className` 引用

### Requirement: MainPage 工作区

系统 SHALL 在 `windows/MainPage.tsx` 内处理首次选择、上次目录重开、拖入目录、进度展示和选片。

#### Scenario: 主页面渲染

- **WHEN** 获得分组和元数据
- **THEN** 在同一窗口内挂载 `Workspace`，提供 Canvas 2D 图片预览、导航和选片操作

#### Scenario: 导出结果 Toast 通知

- **WHEN** 导出操作完成
- **THEN** SHALL 通过 Toast 组件展示结果信息，而非 `alert()`

#### Scenario: 打开失败

- **WHEN** 无法加载上次的目录
- **THEN** 在工作区显示重试和另选目录入口

### Requirement: App.tsx 初始化

`App.tsx` SHALL 在初始化设置后直接挂载主页面，外层保留 ErrorBoundary 和 ToastContainer。

#### Scenario: 设置加载

- **WHEN** 应用启动
- **THEN** 等待设置初始化，再选择直接打开上次目录或调用系统选择器

#### Scenario: ErrorBoundary 和 ToastContainer 包裹

- **WHEN** App 组件渲染
- **THEN** SHALL 在组件树外层包含 ErrorBoundary 和 ToastContainer

### Requirement: CSS 变量系统

系统 SHALL 在 `styles/variables.css` 中定义 CSS 变量，包括亮色主题（`:root`）和暗色主题（`[data-theme="dark"]`）两套完整变量集。涵盖主色调、语义色、中性色、面板样式、间距、字体等。

#### Scenario: CSS 变量可用

- **WHEN** 任意组件使用 `var(--color-primary)`
- **THEN** SHALL 解析为当前主题对应的颜色值

### Requirement: 全局样式

`styles/global.css` SHALL 导入 `variables.css`，定义 box-sizing 重置（border-box）、body margin 为 0、font-family 设为系统字体栈、基础滚动条样式。

#### Scenario: 全局样式生效

- **WHEN** 应用加载
- **THEN** body margin SHALL 为 0，所有元素 box-sizing SHALL 为 border-box
