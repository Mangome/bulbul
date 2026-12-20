## MODIFIED Requirements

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


### Requirement: 前端导出流程编排

系统 SHALL 在用户选择目标后显示进度和结果，保留用户选择并支持仅重试失败项。

#### Scenario: 完整导出流程
- **WHEN** 已选跨组照片后点击导出或使用组合键并确认目录
- **THEN** 按选择快照复制原片，显示进度与结果，保留入选标记

#### Scenario: 用户取消目录选择
- **WHEN** 取消目录选择
- **THEN** 不启动复制，不改选择

#### Scenario: 部分失败后重试
- **WHEN** 部分失败后重试
- **THEN** 向同一目录仅提交失败 hash，成功项不重复复制，所有失败可查看
