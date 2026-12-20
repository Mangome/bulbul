## ADDED Requirements

### Requirement: 整组就地放大

系统 SHALL 在照片格内联动放大，并显示当前取景区域的缩略图。

#### Scenario: 从整图进入放大
- **WHEN** 从整图进入放大
- **THEN** 有检测结果的帧以最高置信度鸟框中心为初始参照，缺失时使用画面中心，所有帧共享倍率与相对偏移

#### Scenario: 点按或拖动取景框后移走指针
- **WHEN** 点按或拖动取景框后移走指针
- **THEN** 停留和离开均不改变定位，拖动不触发选片，内容不越界

### Requirement: 联动缩放与平移

系统 SHALL 允许用 Z、放大镜按钮、触控板捏合等操作整组缩放。

#### Scenario: 在照片上捏合
- **WHEN** 在照片上捏合
- **THEN** 围绕指针有界缩放，不缩放整个应用

#### Scenario: 放大且照片可全部显示
- **WHEN** 放大且照片可全部显示
- **THEN** 双指平移同步移动取景，长组保留滚动

### Requirement: 放大切换过渡

系统 SHALL 执行短促的缩放过渡并尊重减少动态效果设置。

#### Scenario: 开启减少动态效果
- **WHEN** 开启减少动态效果
- **THEN** 缩放和切换立即生效，不依赖动画结束事件

## REMOVED Requirements

### Requirement: Loupe 放大镜组件
**Reason** 原行为与已确认的显式定位和选片工作流冲突。
**Migration** 使用「整组就地放大」规则。

### Requirement: 放大镜倍率调节
**Reason** 原行为与已确认的显式定位和选片工作流冲突。
**Migration** 使用「联动缩放与平移」规则。

### Requirement: 放大镜显示/隐藏过渡
**Reason** 原行为与已确认的显式定位和选片工作流冲突。
**Migration** 使用「放大切换过渡」规则。

### Requirement: 放大镜触发方式（悬停 / 长按）
**Reason** 跟随式放大会影响连拍对比。
**Migration** 使用整组放大按钮、Z 或捏合。
