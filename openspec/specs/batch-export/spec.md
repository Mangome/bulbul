## Purpose

将会话中用户选中的原始文件复制到所选目录，报告逐项进度及失败明细，确保已有目标文件和原始文件保持不变。

## Requirements

### Requirement: Rust 端批量文件复制

系统 SHALL 按会话哈希复制原片，返回 exportedCount、totalCount、targetDir、failedFiles 和对应的 failedHashes。

#### Scenario: 正常导出全部成功
- **WHEN** 复制五个可用原片
- **THEN** 成功数和总数均为五，两份失败数组均为空

#### Scenario: 目标目录不存在时自动创建
- **WHEN** 目标目录不存在且父目录可写
- **THEN** 创建目录后复制

#### Scenario: 部分文件复制失败
- **WHEN** 部分源文件不可用
- **THEN** 继续复制其余项，失败原因和 hash 一一对应，已有同名文件保持不变

### Requirement: 文件名冲突重命名

当目标目录中已存在同名文件时，系统 SHALL 自动追加 `_1`、`_2` 等后缀进行重命名。

#### Scenario: 同名文件重命名

- **WHEN** 目标目录已存在 `IMG_001.nef`，导出的文件也叫 `IMG_001.nef`
- **THEN** 导出文件重命名为 `IMG_001_1.nef`

#### Scenario: 多次冲突递增后缀

- **WHEN** 目标目录已存在 `IMG_001.nef` 和 `IMG_001_1.nef`
- **THEN** 导出文件重命名为 `IMG_001_2.nef`

### Requirement: 导出进度推送

Rust 端在每复制完一个文件后 SHALL emit `export-progress` 事件，payload 为 `{ current: usize, total: usize, current_file: Option<String>, elapsed_ms: f64 }`。

#### Scenario: 导出进度事件推送

- **WHEN** 正在导出第 3 个文件（共 5 个），文件名为 `IMG_003.nef`，已耗时 8000ms
- **THEN** emit `export-progress` 事件，payload 为 `{ current: 3, total: 5, current_file: Some("IMG_003.nef"), elapsed_ms: 8000.0 }`

#### Scenario: hash 未找到源文件时的进度事件

- **WHEN** 正在导出第 2 个文件（共 5 个），但该 hash 未找到源文件，已耗时 5000ms
- **THEN** emit `export-progress` 事件，payload 为 `{ current: 2, total: 5, current_file: None, elapsed_ms: 5000.0 }`

### Requirement: 选择导出目录

`select_export_dir` 命令 SHALL 调用 `tauri-plugin-dialog` 打开文件夹选择对话框，返回用户选择的路径或 `None`（取消）。

#### Scenario: 用户选择目录

- **WHEN** 用户在对话框中选择了 `D:\exports` 目录
- **THEN** 命令返回 `Some("D:\\exports")`

#### Scenario: 用户取消选择

- **WHEN** 用户在对话框中点击取消
- **THEN** 命令返回 `None`

### Requirement: 前端导出流程编排

系统 SHALL 在用户选择目标后显示进度和结果，保留用户选择并支持仅重试失败项。

#### Scenario: 完整导出流程
- **WHEN** 已选跨组照片后点击导出或使用组合键并确认目录
- **THEN** 按选择快照复制原片，较慢时显示进度，完成后显示结果，保留入选标记

#### Scenario: 用户取消目录选择
- **WHEN** 取消目录选择
- **THEN** 不启动复制，不改选择

#### Scenario: 部分失败后重试
- **WHEN** 部分失败后重试
- **THEN** 向同一目录仅提交失败 hash，成功项不重复复制，所有失败可查看

#### Scenario: 在途保护
- **WHEN** 选取目标或复制尚未完成
- **THEN** 锁定本批选择、重复提交、目录替换与缓存清理，关闭窗口不会打断复制

#### Scenario: 打开导出目录
- **WHEN** 点击导出成功回执
- **THEN** 系统用 open_export_folder 打开本会话最近实际导出的目录，目录不可用时提示错误
