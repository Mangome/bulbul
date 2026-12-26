## Purpose

物种地理分布过滤能力：根据 GPS 坐标查询当地可能出现的物种列表，对分类概率向量进行地理过滤，提升鸟种识别精度。

## Requirements

### Requirement: 物种地理分布网格数据加载

系统 SHALL 在首次使用地理过滤时从 `species_grid_1deg.json.gz` 加载预计算的 1° 网格物种分布数据到内存缓存，后续复用缓存。网格格式为 `{"lat_idx,lng_idx": [cls0, cls1, ...]}`，其中 lat_idx 和 lng_idx 为整度数，cls 为模型输出索引（0-indexed）。

#### Scenario: 首次过滤时加载数据

- **WHEN** 系统首次调用地理过滤函数
- **THEN** 从资源目录读取 `species_grid_1deg.json.gz`，解压并反序列化为 `HashMap<String, Vec<u16>>`，缓存在全局静态变量中

#### Scenario: 后续过滤使用缓存

- **WHEN** 系统第二次调用地理过滤函数
- **THEN** 使用内存缓存的网格数据，无需重新读取文件

#### Scenario: 数据文件不存在时降级

- **WHEN** `species_grid_1deg.json.gz` 文件不存在
- **THEN** log warn 并返回 None，分类不应用地理过滤（降级为全量搜索）

### Requirement: GPS 坐标查询当地物种列表

系统 SHALL 提供 `query_local_species(lat: f64, lng: f64, grid_path: &Path) -> Option<Vec<u16>>` 函数，根据 GPS 坐标在 1° 网格中查询该位置可能出现的物种 cls 索引列表。此函数保留用于单点查询。未指定地域时不查询默认坐标。

#### Scenario: 北京坐标查询

- **WHEN** 输入 lat=39.9, lng=116.4
- **THEN** 查找 key="39,116"，返回该网格单元内的物种 cls 列表

#### Scenario: 海洋坐标查询

- **WHEN** 输入坐标在海洋区域（无网格数据）
- **THEN** 返回 None，表示该位置无分布数据

#### Scenario: 负数经纬度

- **WHEN** 输入 lat=-33.9, lng=151.2（悉尼）
- **THEN** 查找 key="-34,151"，正确返回该区域的物种列表

#### Scenario: 边界坐标

- **WHEN** 输入 lat=40.0, lng=116.0（恰好在整数度上）
- **THEN** 查找 key="40,116"，返回该网格单元的物种列表

### Requirement: 边界框范围物种查询

系统 SHALL 提供 `query_local_species_in_bbox(min_lat: f64, max_lat: f64, min_lng: f64, max_lng: f64, grid_path: &Path) -> Option<Vec<u16>>` 函数，查询给定经纬度边界框内所有 1° 网格单元的物种并集。

#### Scenario: 云南省边界框查询
- **WHEN** 输入 min_lat=21.0, max_lat=29.5, min_lng=97.5, max_lng=106.5
- **THEN** 遍历 lat=21..29, lng=97..106 的所有网格 key，将每个网格的物种 cls 列表合并为去重并集返回

#### Scenario: 边界框跨网格边界
- **WHEN** 输入 min_lat=39.4, max_lat=41.1（北京）
- **THEN** 遍历 lat=39..41 的网格行，包含边界整数度对应的网格

#### Scenario: 边界框内无网格数据
- **WHEN** 边界框区域内没有任何网格数据（如海洋区域）
- **THEN** 返回 None

#### Scenario: 空边界框
- **WHEN** min_lat=0, max_lat=0, min_lng=0, max_lng=0
- **THEN** 返回 None，表示不应用地理过滤

### Requirement: 物种概率的地域加权

系统 SHALL 为每批分类计算一次地域权重。全国模式用随包的中国历史观测频次表，常见种乘以 4、次常见种乘以 2，其他种保持 1 倍。指定省份或海外地区时，当地网格物种并集去重后乘以 2。仅国内省份同时使用全国权重。单帧与融合分别从原始视觉概率出发，各乘数只应用一次，最后归一化。

#### Scenario: 默认地域与恢复选择

- **WHEN** 从未保存过拍摄地域
- **THEN** 选择「中国」，发送 `chinaPrior=true`，不查询全国外接矩形
- **WHEN** 已保存省份、海外地区或全球（`region: null`）
- **THEN** 恢复保存值。国内省份传入边界及 `chinaPrior=true`，海外地区和全球关闭全国权重

#### Scenario: 只启用网格时当地物种有相近的视觉证据

- **WHEN** 两种鸟的视觉概率为 0.6 和 0.4，只有第二种在地域列表中
- **THEN** 第二种鸟以 0.8 / 1.4 成为首选

#### Scenario: 只启用网格时分布表缺少强视觉候选

- **WHEN** 两种鸟的视觉概率为 0.99 和 0.01，只有第二种在地域列表中
- **THEN** 第一种鸟仍为首选，第二种的分数低于 0.02

#### Scenario: 未选择地域或地域数据为空

- **WHEN** 选择全球或命令未提供任何地域参数
- **THEN** 使用全球视觉概率，不应用地域加权
- **WHEN** 指定国内省份但网格数据不可用
- **THEN** 保留全国权重，不将降级结果缓存为完整省级结果

### Requirement: 国内前五候选二次排序

系统 SHALL 在中国与国内省份模式下对地域加权后的前五名使用离线国内和全球历史记录比例复核。只在前五名内调整，不改变检测框、原始视觉概率或合焦评分。单帧与轨迹均值各自最多重排一次，不增加模型推理。

#### Scenario: 中等置信度下更换首选

- **WHEN** 原首选分数在 [0.10, 0.85) 内，重排后其他候选分数明确领先且仍达到显示门槛
- **THEN** 使用新首选，最高分不高于原首选分数，前五名总分不变

#### Scenario: 保留原判

- **WHEN** 判定为全球或海外模式，或原首选低于 0.10 或达到 0.85，或重排没有明确的新首选
- **THEN** 保留原排序和分数

#### Scenario: 旧的国内识别缓存

- **WHEN** 读取已做分块补检但未启用重排的国内缓存
- **THEN** 只刷新已有检测框的鸟名和分数，复用合焦分数与未检出结果

### Requirement: 省级石䳭复核

系统 SHALL 在已有国内复核结束后，仅当有效省级选区的边界与省级观测表完全匹配，且黑喉石䳭与东亚石䳭占据前两名时，使用该省的两种观测次数辅助排序。复用同一套前五名分数保护规则，不增加模型调用，不改变原始视觉概率。

#### Scenario: 省内观测有明确倾向

- **WHEN** 首选分数位于 [0.10, 0.85)，两种省内观测合计至少 20 条，分别加 2 后第二名的观测数至少为第一名的 4 倍
- **THEN** 第二名分数乘以平滑比例的平方根，倍率上限为 4。只有明确胜出并达到显示门槛才改判

#### Scenario: 不可使用省级证据

- **WHEN** 未明确选择省份、网格不可用、观测支持不足或两种鸟未直接竞争前两名
- **THEN** 保留原有结果。全国和海外缓存仍可复用，旧省级缓存只刷新已有框的鸟种

### Requirement: 网格数据资源打包

`species_grid_1deg.json.gz` SHALL 作为 Tauri 资源文件打包到 `resources/models/` 目录下，随应用分发。构建脚本和 Tauri 配置 SHALL 确保该文件在开发和发布模式下均可正确访问。

#### Scenario: 开发模式路径

- **WHEN** 在开发模式下运行 `npm run tauri dev`
- **THEN** 网格数据从 `src-tauri/resources/models/species_grid_1deg.json.gz` 加载

#### Scenario: 发布模式路径

- **WHEN** 在已安装的应用中运行
- **THEN** 网格数据从 Tauri resource_dir 解析的路径加载
