## Purpose

定义桌面端的活跃选片会话、后台任务和新目录的准备过程，保证选片、元数据、原片路径及导出映射始终归属同一目录。

## Requirements

### Requirement: SessionState 结构体定义
系统 SHALL 使用 SessionState 保存当前目录、文件名与 hash 的双向映射、原片路径、分组输入、分组结果、预览元数据和检测缓存。取消标记与会话绑定。

#### Scenario: 保存单帧评分
- **WHEN** 收到当前任务的单帧识别结果
- **THEN** detection_cache 的 DetectionCacheEntry 保存 score、method 和 bboxes，同时更新 metadata_cache 中的对应字段

#### Scenario: SessionState 初始化
- **WHEN** 调用 `SessionState::new()` 或 `SessionState::default()`
- **THEN** current_folder SHALL 为 None，所有 HashMap SHALL 为空（包括 detection_cache），image_infos SHALL 为 None，processing_state SHALL 为 Idle，cancel_flag SHALL 为 false，cache_dir SHALL 为空 PathBuf，process_results SHALL 为 None

#### Scenario: 缓存恢复填充 SessionState
- **WHEN** 从磁盘缓存恢复处理结果
- **THEN** process_results SHALL 为 Some(Vec<ProcessResult>)，包含所有图片的处理结果，filename_hash_map、hash_filename_map、hash_path_map、metadata_cache、phash_cache SHALL 从缓存数据恢复

#### Scenario: pHash 缓存读写
- **WHEN** 计算完一张图片的 pHash 后
- **THEN** 存入 `phash_cache`，key 为文件路径 hash，value 为 u64 pHash 值

#### Scenario: 处理流水线更新 SessionState
- **WHEN** `process_folder` 成功处理 N 个 NEF 文件
- **THEN** `filename_hash_map` SHALL 包含 N 个 filename→hash 映射，`hash_filename_map` SHALL 包含 N 个 hash→filename 映射，`hash_path_map` SHALL 包含 N 个 hash→path 映射，`metadata_cache` SHALL 包含 N 个 hash→ImageMetadata 映射，`image_infos` SHALL 包含 N 个 ImageInfoWithPhash 条目（已按 capture_time, filename 排序）

#### Scenario: 重复处理同一文件夹
- **WHEN** 对同一文件夹再次调用 `process_folder`
- **THEN** SHALL 清空之前的映射数据（包括 detection_cache），重新填充新的处理结果

#### Scenario: FocusScoring 写入 detection_cache
- **WHEN** FocusScoring 后台阶段完成一张照片的检测和分类
- **THEN** SHALL 将该照片的 (score, method, bboxes) 写入 detection_cache，key 为照片 hash

#### Scenario: reclassify 读取 detection_cache
- **WHEN** reclassify 命令被调用
- **THEN** SHALL 从 detection_cache 读取检测结果（bboxes），复用检测框仅重跑分类

#### Scenario: reclassify 更新 detection_cache
- **WHEN** reclassify 命令完成一张照片的重分类
- **THEN** SHALL 用新的分类结果（含更新后的 species_name 和 species_confidence）覆盖 detection_cache 中对应 hash 的 bboxes

### Requirement: SessionState 作为 Tauri 共享状态
系统 SHALL 使用 `tauri::State<Arc<Mutex<SessionState>>>` 类型在 Tauri Commands 间共享 SessionState。在 `lib.rs` 的 Tauri Builder 中 SHALL 通过 `.manage()` 注册。

#### Scenario: 多 Command 并发访问安全
- **WHEN** 两个 Tauri Command 同时尝试读取 SessionState
- **THEN** Mutex 保证串行化访问，无数据竞争

#### Scenario: State 在 Command 中可获取
- **WHEN** 一个 Tauri Command 声明参数 `state: tauri::State<'_, Arc<Mutex<SessionState>>>`
- **THEN** SHALL 能成功获取到锁并读写 SessionState

### Requirement: 独立准备与原子切换
系统 SHALL 用 pending_scan 指向正在准备的会话的取消标记，在持锁期间只做校验和替换。last_export 仅记录当前会话最近提交的导出目录。

#### Scenario: 切换成功
- **WHEN** 新目录产生有效分组且未被取消
- **THEN** 替换会话并让旧评分任务停止写入，保留同一个缓存目录

#### Scenario: 切换失败
- **WHEN** 新流水线取消、异常或没有分组
- **THEN** 旧的原片路径、检测结果和分组仍可使用

### Requirement: SessionState 初始化时设置缓存目录
系统 SHALL 提供 `SessionState::with_cache_dir(cache_dir: PathBuf)` 构造方法，在应用启动时通过 Tauri 路径 API 获取缓存目录并传入。

#### Scenario: 带缓存目录初始化
- **WHEN** 调用 `SessionState::with_cache_dir(PathBuf::from("C:\\Users\\test\\AppData\\Local\\bulbul"))`
- **THEN** `cache_dir` SHALL 为传入的路径，其余字段 SHALL 为默认值
