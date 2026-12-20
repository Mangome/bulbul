## ADDED Requirements

### Requirement: 连拍选片与撤销

系统 SHALL 以 hash 管理选择，使用勾选标记和边框区分当前帧与已选帧。

#### Scenario: 在连拍中单击或点击勾选框
- **WHEN** 在连拍中单击或点击勾选框
- **THEN** 选择仅切换一次，拖动不触发选择，可撤销单张和批量操作

#### Scenario: 在已选中清空
- **WHEN** 在已选中清空
- **THEN** 需要显式确认，可撤销，原片不变

### Requirement: 按需信息

系统 SHALL 按需显示文件名和评分。

#### Scenario: 悬停、移出或长按
- **WHEN** 悬停、移出或长按
- **THEN** 不触发放大，鼠标经过不会改变选片，未检出不显示虚构分数

## REMOVED Requirements

### Requirement: 图片点击选中/取消
**Reason** 原行为与已确认的显式定位和选片工作流冲突。
**Migration** 使用「连拍选片与撤销」规则。

### Requirement: 图片悬停高亮
**Reason** 原行为与已确认的显式定位和选片工作流冲突。
**Migration** 使用「按需信息」规则。
