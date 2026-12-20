## MODIFIED Requirements

### Requirement: 设置面板 UI 组件
系统 SHALL 提供右侧滑出设置面板（`SettingsPanel`），宽度 320px，包含若干区域：分组参数、交互、版本更新、缓存管理。面板 SHALL 使用毛玻璃背景和 `motion/react` 滑入动画。

#### Scenario: 打开设置面板
- **WHEN** 用户点击更多菜单中的设置
- **THEN** 设置面板 SHALL 从右侧滑入显示，同时显示半透明遮罩

#### Scenario: 关闭设置面板
- **WHEN** 用户点击遮罩区域或面板内关闭按钮
- **THEN** 设置面板 SHALL 滑出隐藏

#### Scenario: 面板打开时自动查询缓存大小
- **WHEN** 设置面板打开
- **THEN** SHALL 自动调用 `getCacheSize()` 获取最新缓存信息并显示

## ADDED Requirements

### Requirement: 照片叠加偏好

系统 SHALL 提供照片信息和叠加层控制。

#### Scenario: 读取旧悬停设置
- **WHEN** 读取旧悬停设置
- **THEN** 旧值不再触发悬停或长按放大

### Requirement: 更多菜单设置入口

系统 SHALL 在顶部更多操作中提供设置入口。

#### Scenario: 选择设置
- **WHEN** 选择设置
- **THEN** 打开设置，菜单关闭

## REMOVED Requirements

### Requirement: 设置面板交互区域
**Reason** 原行为与已确认的显式定位和选片工作流冲突。
**Migration** 使用「照片叠加偏好」规则。

### Requirement: TopNavBar 设置按钮
**Reason** 原行为与已确认的显式定位和选片工作流冲突。
**Migration** 使用「更多菜单设置入口」规则。
