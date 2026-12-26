## Purpose

全球鸟种分类能力：使用 ResNet34/MetaFGNet ONNX 模型对鸟类检测框裁剪区域进行 10,964 种全球鸟类的物种分类，包括模型推理、预处理、后处理、物种数据库和融合适配。

## Requirements

### Requirement: ResNet34 全球鸟类分类模型推理

系统后端 SHALL 使用 ResNet34/MetaFGNet 量化 ONNX 模型（bird_classifier.onnx）进行鸟种分类，覆盖 10,964 种全球鸟类。模型文件从资源目录加载，缓存在内存中避免重复加载。系统 SHALL 按拍摄地域使用全国观测频次或地域网格对 softmax 概率加权。

#### Scenario: 首次推理加载模型

- **WHEN** 系统首次调用分类函数
- **THEN** 从资源目录加载 bird_classifier.onnx 到 ONNX Runtime Session，缓存在内存

#### Scenario: 后续推理使用缓存

- **WHEN** 系统第二次调用分类函数
- **THEN** 使用内存缓存的 Session，无需重新加载模型文件

#### Scenario: 模型输入格式

- **WHEN** 对裁剪后的鸟图执行分类推理
- **THEN** 输入张量形状为 [1, 3, 224, 224]，数据类型 float32，使用 ImageNet 标准归一化（mean=[0.485, 0.456, 0.406], std=[0.229, 0.224, 0.225]）

#### Scenario: 模型输出格式

- **WHEN** 分类推理完成
- **THEN** 随包模型输出 [1, 11000] 的原始 logits。数据库的 class_id 从 1 开始连续编号，仅将前 10,964 个有名称映射的类别送入 softmax

#### Scenario: 指定拍摄地域

- **WHEN** 默认或手动选中中国
- **THEN** 依据国内历史观测频次加权，未收录物种仍可成为首选
- **WHEN** 用户手动选择国内省份
- **THEN** 同时参考全国档位和省级网格，海外地区只使用当地网格

#### Scenario: 全球识别

- **WHEN** 用户选择全球或恢复已保存的全球设置
- **THEN** 分类 SHALL 不应用地理加权，所有 10,964 种均可匹配

### Requirement: ImageNet 标准预处理

分类前 SHALL 对输入图片执行 ImageNet 标准预处理：直接 Resize 到 224x224 → RGB 像素值除以 255 → 减去 ImageNet 均值 → 除以 ImageNet 标准差 → HWC 转 CHW 通道排列。

#### Scenario: 非正方形图片 Resize

- **WHEN** 输入裁剪区域为 300x200 像素
- **THEN** 直接 Resize 到 224x224（不保持宽高比），与模型训练时预处理一致

#### Scenario: ImageNet 归一化

- **WHEN** 像素 RGB 值为 (128, 64, 32)
- **THEN** 归一化后 R = (128/255 - 0.485) / 0.229 ≈ 0.073，G = (64/255 - 0.456) / 0.224 ≈ -0.860，B = (32/255 - 0.406) / 0.225 ≈ -1.234

#### Scenario: 通道排列 HWC→CHW

- **WHEN** 预处理完成
- **THEN** 输出张量按 [N, C, H, W] 排列，即 R 通道全部像素 → G 通道全部像素 → B 通道全部像素

### Requirement: Softmax 后处理

分类推理后 SHALL 对原始 logits 执行 softmax 转换为概率分布。按地域配置加权并在国内模式下复核前五名，输出最终首选类别。

#### Scenario: softmax 转概率

- **WHEN** 模型输出 logits 向量
- **THEN** 对 logits 执行 softmax，概率和为 1.0

#### Scenario: argmax 取最佳类别

- **WHEN** 全球模式下 softmax 后概率分布中类别 42 的概率最高（0.65）
- **THEN** 返回 (class_idx=42, confidence=0.65)

### Requirement: 10,964 种全球物种数据库

系统 SHALL 提供 10,964 种鸟类的物种数据库（species_database.json），每个条目包含 class_id、scientific_name、common_name_en、common_name_zh、order、family、genus。

#### Scenario: 物种名称查找

- **WHEN** 分类结果 class_idx=42（0-indexed）
- **THEN** 查找 class_id=43 的数据库条目，返回 display_name（优先中文名，fallback 英文名）

#### Scenario: 中文名称覆盖

- **WHEN** 数据库条目 common_name_zh 非空
- **THEN** display_name 返回中文名

#### Scenario: 中文名称缺失回退

- **WHEN** 数据库条目 common_name_zh 为空或 null
- **THEN** display_name 返回英文名

### Requirement: 国内近似种的紧裁剪复核

系统 SHALL 在国内前五重排后，复用分类器已有的紧裁剪分数复核绣眼鸟属、柳莺属、山椒鸟属和石䳭属。仅允许同属且在原前五内的类别替换首选。原始视觉概率仍用于弱框确认和组内融合。

#### Scenario: 保留原首选

- **WHEN** 首选不在四个目标属内、首选分数不在 [0.10, 0.85) 内、缺少紧裁剪证据，或选择全球及海外模式
- **THEN** 不改变首选或置信度，不追加裁剪、模型推理或鸟眼定位

#### Scenario: 单帧和连拍复核

- **WHEN** 紧裁剪和整鸟相对分数支持另一个同属候选
- **THEN** 仅在复核后明确领先时改变首选，不得扩大前五总分或提高首选分数
- **WHEN** 连拍轨迹缺少某候选的紧裁剪分数
- **THEN** 该候选不参与额外校正，其余候选按类别 ID 对齐后再求均值

### Requirement: 离线单帧 Top-5 评估

本地评估入口 SHALL 在同一套检测、分块、裁剪、地域权重和重排逻辑下按类别 ID 比较每张照片的最高检测分框。可输出地域加权、前五重排及紧裁剪复核三个阶段的前五名与分数。日常选片保留显示门槛，只传输首选。

#### Scenario: 正确鸟种排在前五但不是首选

- **WHEN** 参考鸟种在五个得分最高的有效类别中排第 2 至 5 名
- **THEN** 计入 Top-5，单独记录名次，不计入 Top-1。分数相同时与生产首选采用相同顺序

#### Scenario: 漏检和对照

- **WHEN** 带标注鸟图没有确认鸟框
- **THEN** 该照片计入端到端正确率分母，不计入已检出照片分母
- **WHEN** 清单的学名为空字符串
- **THEN** 单独统计非鸟对照与补检产生的框，不参与鸟种正确率计算

### Requirement: 调整物种置信度阈值

物种最低置信度阈值 SHALL 从 0.25 调整为 0.10，以适应 10,964 类分类下置信度自然分散的特点。

#### Scenario: 高置信度物种标注

- **WHEN** 分类置信度 ≥ 0.10
- **THEN** 在 DetectionBox 中填充 species_name 和 species_confidence

#### Scenario: 低置信度物种过滤

- **WHEN** 分类置信度 < 0.10
- **THEN** 不标注物种名称，DetectionBox 的 species_name 保持 None

### Requirement: 多帧融合维度适配

分组内多帧融合 SHALL 复用逐帧推理的原始概率。只融合相邻帧中互相唯一、IoU 至少 0.30 的匹配框，先取逐元素均值，再应用一次地域加权。

#### Scenario: 鸟框置信度排序改变

- **WHEN** 同组两只鸟在前后帧的检测置信度排序互换
- **THEN** 按位置匹配，不能将同一个序号的不同鸟合并

#### Scenario: 漏检、推理失败或匹配歧义

- **WHEN** 某帧缺框、分类失败，或同一框能匹配多个目标
- **THEN** 断开相应轨迹，其他框保留自身的分类对应关系。首帧无鸟不阻止后续帧建立匹配

#### Scenario: 融合证据不足或冲突

- **WHEN** 融合最高概率低于 0.10，或轨迹中存在置信度至少 0.50 且物种不同的单帧判断
- **THEN** 保留该轨迹各帧的原判断

### Requirement: 常规裁剪与低置信度复核

分类前裁剪检测框区域时 SHALL 保持向外扩展 25% 的 padding（CROP_PADDING_RATIO），以保留背景上下文信息。

#### Scenario: 正常检测框裁剪

- **WHEN** 检测框像素尺寸 400x300
- **THEN** 向外扩展 100px/75px padding，裁剪区域为 600x450

#### Scenario: 检测框紧贴边界

- **WHEN** 检测框紧贴图片左上角
- **THEN** padding 被 clamp 到图片边界，不超出范围

#### Scenario: 低置信度复核

- **WHEN** 常规裁剪的最高视觉概率低于 0.85
- **THEN** 使用每侧外扩 7% 的裁剪再分类一次，取两次视觉概率的均值。两次裁剪范围相同或复核失败时保留常规结果
