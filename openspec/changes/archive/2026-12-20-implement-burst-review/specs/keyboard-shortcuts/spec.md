## ADDED Requirements

### Requirement: 连拍分组导航

系统 SHALL 在连拍中用 A/D 或 W/S 切换分组。

#### Scenario: 按 D 进入下一组
- **WHEN** 按 D 进入下一组
- **THEN** 同步分组索引、实际 ID 和胶片条，首尾不越界

### Requirement: 分层退出

系统 SHALL 依次关闭顶层交互、还原缩放、退出比较或复核，并保护选择。

#### Scenario: 对比中放大后连按两次 Esc
- **WHEN** 对比中放大后连按两次 Esc
- **THEN** 第一次恢复全图，第二次返回连拍，均保留选片

#### Scenario: 处理进度可取消时按 Esc
- **WHEN** 处理进度可取消时按 Esc
- **THEN** 发出取消请求

### Requirement: 选片工作区快捷键

系统 SHALL 让方向键移动当前帧，C 切换比较，空格选片或定位，I 控制信息，Ctrl 或 Command 加 Z 撤销。

#### Scenario: 焦点位于对话框或输入控件
- **WHEN** 焦点位于对话框或输入控件
- **THEN** 底层画布不响应快捷键

#### Scenario: 右图获得焦点时按空格
- **WHEN** 右图获得焦点时按空格
- **THEN** 仅切换右图入选状态，选中数量同步

## MODIFIED Requirements

### Requirement: Ctrl 组合键

工作区 SHALL 支持以下组合键，macOS 可用 Command 代替 Ctrl。

- `Ctrl+O`: 打开文件夹选择对话框
- `Ctrl+E`: 导出选中图片
- `Ctrl+A`: 全选当前分组内所有图片

#### Scenario: Ctrl+A 全选当前分组

- **WHEN** 在连拍视图中，selectedGroupId 指向一个有 10 张图片的分组，用户按 Ctrl+A
- **THEN** 该分组的 10 张图片全部加入 SelectionStore 的 selectedHashes

#### Scenario: Ctrl+E 触发导出

- **WHEN** SelectionStore 中有选中图片，用户按 Ctrl+E
- **THEN** 弹出系统文件夹选择对话框，流程与点击导出按钮一致

#### Scenario: Ctrl+O 打开文件夹

- **WHEN** 用户按 Ctrl+O
- **THEN** 打开文件夹选择对话框

### Requirement: 输入框聚焦时跳过快捷键

当 document.activeElement 为 input、textarea 或 contenteditable 元素时，工作区 SHALL 跳过所有快捷键处理。

#### Scenario: 输入框聚焦时按 W

- **WHEN** 用户在输入框中聚焦，按下 W 键
- **THEN** 不触发分组切换，字符正常输入到输入框

## REMOVED Requirements

### Requirement: W/S 键分组切换
**Reason** 原行为与已确认的显式定位和选片工作流冲突。
**Migration** 使用「连拍分组导航」规则。

### Requirement: Escape 键多功能
**Reason** 原行为与已确认的显式定位和选片工作流冲突。
**Migration** 使用「分层退出」规则。

### Requirement: Canvas 事件处理中的全局快捷键
**Reason** 原行为与已确认的显式定位和选片工作流冲突。
**Migration** 使用「选片工作区快捷键」规则。
