## Purpose

规定主窗口中逐帧查看、分组切换、选片和导出快捷键的作用范围及优先级，保护输入、弹窗操作及已有选片结果。

## Requirements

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

### Requirement: 连拍分组导航

系统 SHALL 在连拍中用 A/D 或 W/S 切换分组。

#### Scenario: 按 D 进入下一组
- **WHEN** 按 D 进入下一组
- **THEN** 同步分组索引、实际 ID 和胶片条，首尾不越界

### Requirement: 分层退出

系统 SHALL 依次关闭顶层交互、还原缩放、退出比较或复核，并保护选择。

#### Scenario: 对比中放大后连按两次 Esc
- **WHEN** 对比中放大后连按两次 Esc
- **THEN** 第一次恢复全图，第二次返回进入对比的视图，均保留选片

#### Scenario: 处理进度可取消时按 Esc
- **WHEN** 处理进度可取消时按 Esc
- **THEN** 发出取消请求

### Requirement: 选片工作区快捷键

系统 SHALL 让方向键移动当前帧，C 切换比较，空格选片，Enter 从复核定位原组，F 进入或退出单张，Z 放大或复位，I 控制信息，Ctrl 或 Command 加 Z 撤销。

#### Scenario: 焦点位于对话框或输入控件
- **WHEN** 焦点位于对话框或输入控件
- **THEN** 底层画布不响应快捷键

#### Scenario: 右图获得焦点时按空格
- **WHEN** 右图获得焦点时按空格
- **THEN** 仅切换右图入选状态，选中数量同步

#### Scenario: 从鼠标切换到键盘
- **WHEN** 点击胶片条切组后按空格
- **THEN** 新组首帧切换一次，按住空格不重复处理，Tab 主动聚焦的控件保留原生键盘操作

#### Scenario: 对比候选
- **WHEN** 用户点击左图再按空格
- **THEN** 点击切换左图入选，空格切换右图入选，方向键仅更换右图
