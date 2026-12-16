# 云食册 iOS App

SwiftUI 原生 App，计划和验收标准见 [iOS App 打磨目标](../../docs/dev/ios-roadmap.md)。

「我的 → 做菜足迹」可按日期回看本机的下厨与学会记录。菜谱详情先记录「做过」，再按需主动「记为学会」；厨房工作台末尾的「完成做菜」提供可跳过的收尾卡片。两种进度独立，支持单次删除、撤销学会和庆祝时即时回滚。旧本机记录保留原日期自动迁移，详见[做菜足迹与学会状态](../../docs/dev/ios-cooking-footprint.md)。

已学会番茄炒蛋、蒸蛋羹或拍黄瓜后，可在「我的拿手菜」分别下载每道菜的配图和可旋转 3D 模型。素材支持离线查看和分别删除，详见[离线素材包](../../docs/dev/ios-showcase-assets.md)。

菜谱详情中的「厨房工作台」提供图文做法、备料清单和计时器；宽屏并排展示，窄屏分段切换，可选择上下排列的「台面」布局。使用新 SDK 构建时支持 iOS 27.1 的系统折叠分区。交互、保存规则及验证范围见 [厨房工作台](../../docs/dev/ios-kitchen-workbench.md)。

「找菜」首屏保留紧凑输入和食材快选；右上视图图标在「食材快选／云厨房」间切换并保留本餐选择，场景和目标归入筛选，三道灵感后置。「菜谱」右上骰子打开随机面板，首次立即给一道、点击换一道播放卡片动效；与找菜灵感共用实现和条件，菜谱骰子仅忽略首页菜名搜索。有输入时可点「预览条件」继续使用原生条件确认和会员 AI，普通回车仍只作本地识别。iPad 左侧选择、右侧实时显示结果；辅助字号的菜单与厨房食材篮自适应排版。交互和各阶段验证见 [统一找菜入口](../../docs/dev/dinner-discovery.md)。

TestFlight 发布参数、正式反馈配置和内部组验收见 [原生发布流程](../../docs/dev/ios-testflight.md)。

- `CookCore/`：推荐、搜索、相克判断，移植自 `packages/cook`，和 Web 跑同一份用例。
- `Cook/`：App 界面（SwiftUI）、收藏和浏览记录（SwiftData，有 iCloud 权限时通过 CloudKit 同步）。
- `project.yml`：XcodeGen 工程定义，生成的 `Cook.xcodeproj`、`Info.plist`、`Cook.entitlements` 不提交。

## 本地运行

需要 Xcode 26 和 [XcodeGen](https://github.com/yonaskolb/XcodeGen)（`brew install xcodegen`）。

```bash
# 在仓库根目录
pnpm install
pnpm convert                                  # 生成菜谱 JSON，构建时会拷进 App
xcodegen generate --spec apps/ios/project.yml
open apps/ios/Cook.xcodeproj
```

真机调试和上传 TestFlight 需要先 `export APPLE_DEVELOPMENT_TEAM=你的 Team ID` 再运行 `xcodegen`，并在开发者后台为 `fun.yunle.cook` 开启 iCloud（容器 `iCloud.fun.yunle.cook`）。

```bash
swift test --package-path apps/ios/CookCore   # 只跑核心逻辑
```

CI 的 `ios-tests` 矩阵在 iPhone 和 iPad 模拟器上分组跑单元测试、UI 测试与无障碍审计，`ios` 汇总所有分组的结果。失败时 `Show test failures` 会写出原因，完整结果包位于 Artifacts，名为 `ios-xcresult-<device>-<suite>`，下载后用 Xcode 打开。分组、超时和有限重试规则见 [iOS CI](../../docs/dev/ios-ci.md)。

本地可运行 `pnpm exec tsx scripts/select-ios-test-devices.ts` 选择当前 Xcode 能使用的现有 iPhone／iPad；脚本按实际设备类型识别机型，也能复用自定义名称的设备，并优先保留已验证的 13 英寸 M5 iPad 覆盖。后续按输出的 UDID 运行，常规测试显式设置 `-parallel-testing-enabled NO`。脚本不会创建或清空设备；仅在共享池缺少必要覆盖时新建。需要全新应用状态或隔离时，使用测试数据隔离、其他兼容现有设备或串行排队，不另建同系统同机型副本。

按维护者 2026-10-28 的决定，本机各项目共用模拟器，相同系统版本和机型仅保留一台；共享清单及旧 UDID 替代映射位于 `~/Library/Developer/SimulatorMaintenance/shared-devices.json`。当前本地覆盖 iOS 26.5／27.0／27.1，不再将 iOS 17／18 的运行验收作为本地门禁，也不为历史待办恢复低版本运行时。已有测试结果按原始通过／失败状态保留；此调整不修改 App 的编译部署目标。

本地遇到 `launchd_sim could not bind to session` 或 Xcode 等待模拟器启动 60 秒后超时，先用 `xcrun simctl list devices available` 确定目标 UDID，再运行 `python3 apps/ios/scripts/prepare-simulator.py <UDID>`。脚本仅准备指定设备：检查对应运行时的共享缓存、等待完整启动、确认 SpringBoard 可响应，总超时默认 360 秒；成功后再向同一个 UDID 执行测试。它不清空设备、不重启全局服务。缓存检查依据 [Apple 开发者工程师的排查说明](https://developer.apple.com/forums/thread/807025)。

本地使用 Xcode 27.1 / iPadOS 27.0 时，如果中文输入后的每次操作都报告 `App animations complete notification not received` 并等待约 60 秒，可在模拟器键盘的地球菜单中切换到 English (US) 后重跑。2026-10-24 的验收中，仅切换输入法即消除了该等待，测试仍输入和验证中文菜名、食材及厨具。不要通过跳过断言、禁用应用动画或无限增加超时来判定通过。iPad 的内联搜索框没有 iPhone 的取消按钮，测试需提交并清除搜索后再定位系统返回按钮。

## 菜谱数据

「我的 → 关于云食册 → 数据版本」进入「菜谱数据」页，展示当前内置菜谱数量与可复制的版本标识，复制后显示确认状态。页面说明数据随 App 内置，并提供菜谱与食材数据仓库、实际内置图文做法的来源链接；外部项目展示的当前内容可能与 App 内置版本不同。版本标识来自 `recipe-meta.json` 的 `dataVersion`，不是 Git 提交号；页面不把生成时间作为发布日期，也不展示在线更新状态。

详情页保留系统分组列表，来源入口复用设置页的语义图标与副标题，整行可点击并标注外链方向。复制操作每次均触发系统触觉反馈，并通过 VoiceOver 播报结果；浅色、深色和最大辅助字体分别提供预览。

## 饮食目标

找菜页通过「筛选 → 饮食目标」选择“控制体重”“减少添加糖”或“均衡搭配”，完整结果页保留「更多 → 饮食目标」入口。首屏优先食材快选，已启用目标在输入框下方保留紧凑提示。

可以先按目标浏览已核对做法，再叠加食材、厨具、忌口和其他筛选；食材快选、云厨房、三道灵感、帮我决定及补食材建议共用当前候选池。目标结果展示具体理由，优先打开同包内的已核对图文，也支持进入原生厨房工作台。

首次选择及之后修改目标都会自动保存在独立本机设置，下次启动继续使用，无需额外开启记忆开关；不进入 SwiftData 或 iCloud。清空本餐不修改已保存的默认目标；明确选择“不限目标”会取消保存。目标推荐不会写入现有不含目标条件的排序评测信号。

当前标注覆盖 36 道菜，其中 10 道支持“控制体重”，12 道支持“减少添加糖”，36 道支持食物类别搭配提示。“控制体重”保留原文克或毫升的完整额外烹调油，按原文人数均分，不做单位换算或跨单位营养排序。有效记录降到 10 道以下会自动关闭该目标。目标不是营养成分认证；阅读页说明各目标的核对范围，并隐藏未纳入本次核对的预估热量指标卡片。

标注源为 `packages/data/recipe-dietary.json`，运行 `pnpm dietary:validate` 检查 schema、来源和覆盖。CookCore 核对配方字段、图文指纹与用量文件 SHA-256 后才采用标注；数据缺失、过期或不兼容时继续支持普通推荐。实施范围、审核记录和后续跨端计划见 [饮食目标计划](../../specs/dietary-goals/README.md)。

目标弹窗由页面的稳定父视图持有，从结果区取消目标后仍可点击完成。目标列表在字号变化时重算行高，找菜页支持原生滚动。`DietaryGoalsUITests` 分别固定标准与最大辅助字号：标准字号逐项执行六项可访问性审计，最大字号逐项检查缩放、触控、裁切与语义；当前流程选择、保存和阅读目标做法后，返回找菜页使用「帮我决定」进入已核对详情。此前平台结果和限制见 [历史验证记录](../../specs/dietary-goals/validation.md)，统一入口本轮结果见 [找菜验证](../../docs/dev/dinner-discovery.md)，工程收尾与发布前人工条件见 [收尾清单](../../specs/dietary-goals/closeout.md)。

普通 UI 场景共用明确的初始展示方式、空目标和标准字号；重置发生在测试启动时，之后仍可通过真实控件切换。工作台测试在进入全屏前结束菜谱搜索，避免搜索状态影响布局和点击位置；饮食目标场景继续单独验证标准及最大辅助字号。

## 机构低 GI 食谱

「找菜 → 筛选 → 机构低 GI 食谱」浏览首批 10 道 GI News / University of Sydney 原方外链，支持无食材浏览及现有条件交集。详情显示作者、原文菜名、核对日期、品种与做法要求，并明确没有整菜实验室实测 GI 值；原文目前只有英文，阅读需联网。详情另列国家卫生健康委《成人糖尿病食养指南（2023年版）》问答和 WS/T 652—2019《食物血糖生成指数测定方法》作为中文概念与测定依据，并明确它们不是英文原方的翻译或逐菜认证。审核不足、缺失或不兼容时关闭场景；列表、灵感、随机和云厨房使用同一候选池。来源审核与未收录项见[机构低 GI 食谱](../../specs/dietary-goals/institutional-low-gi.md)。

## 次日便当

在「筛选」选择「次日便当」场景即可浏览 10 道已核对份量与额外用油的图文做法，无需先选食材。它与饮食目标、食材、厨具、难度和忌口取交集；当前与「控制体重」叠加为 9 道。三道灵感、帮我决定、列表与云厨房共用同一候选池，不另开绕过筛选的随机来源。场景不保存为个人偏好，清除筛选或再次点按可取消。

筛选说明提示快速冷却、冷藏运输存放及次日彻底复热；原方依据见图文。详细分装与保存条件见 [第二天带饭](../../docs/guide/next-day-lunch.md)。

## 反馈入口

「我的 → 帮助与反馈」中的「需求墙」直接打开 `https://support.yunle.fun/feedback?product=cook`，保留 Cook 筛选；「支持中心」打开支持中心首页。意见反馈仍在 App 内私密提交，失败时保留内容并提供支持中心私密反馈入口，菜谱纠错保持原流程。

帮助页的入口共用设置列表的图标样式，并附用途说明；外部页面显示外链箭头。「微信客服」与网页版统一读取 [`packages/shared/links.json`](../../packages/shared/links.json)，通过系统打开微信客服页面。「App Store 评价」打开 `https://apps.apple.com/app/id6824589542?action=write-review`，直接前往云食册的商店评论页；应用正式上架后才能在商店评价。「意见反馈」保留问题、功能建议、求菜和其他类型，切换类型不会改变页面标题。「菜谱投稿」固定填写菜名、视频或图文链接以及可选补充说明，校验网页链接与完整内容的 500 字限额；提交时复用 `recipe` 类别，以「菜谱投稿」及字段名称标识内容。两种表单复用私密提交、联系方式和失败兜底，失败保留各字段草稿。

「微信客服」使用白色微信双气泡标识，沿用设置页 18 pt 图形、28 pt 圆角底板与系统绿色；SVG 以模板图像渲染。图标与链接的唯一源文件均在 [`packages/shared`](../../packages/shared/README.md)，Xcode 直接打包共享资产目录和 JSON，Web 直接导入同一资源；不保留 iOS 专属副本。修改资源后重新构建即可生效。

原生入口的发布与实际分发构建验收由 [#133](https://github.com/YunYouJun/cook/issues/133) 跟踪，源码合并不代表已经分发。

## 云乐坊账号

「我的 → AI 设置」可切换本地识别、会员内置服务和个人 API Key。会员资格在选项内显示；个人 API Key 目前仅支持 DeepSeek。粘贴后可先点「测试连接」核验 Key 和余额，再保存并启用。测试不发送做菜内容，也不调用模型。之后可用铅笔按钮更换或删除 Key；Key 只保存在这台设备。做菜搜索可先点「预览条件」修改条件；模型请求仅在主动选择智能找菜并确认发送时发生。来源、额度和隐私说明见[会员 AI 接入](../../docs/dev/ios-managed-ai.md)。

原生云乐坊登录的客户端登记、HTTPS 回调发布条件和会话验证见 [账号接入](../../docs/dev/ios-account.md)。原生微信登录的配置和验收见 [微信登录联调](../../docs/dev/ios-wechat-login.md)。登录与 iCloud 数据同步相互独立。

原生微信入口由 `COOK_WECHAT_LOGIN_ENABLED` 控制，Debug / Release 默认 `NO`。仅在显式启用的 iPhoneOS 构建中下载和链接微信 OpenSDK，安装了微信才显示入口。启用前须验证微信开放平台权限和云乐坊统一登录服务；开关不控制现有云乐坊授权网页或 iCloud 同步。

「使用微信注册」还需要构建显式设置 `COOK_WECHAT_SIGNUP_ENABLED=YES`。生产和普通联调构建默认关闭。

## 冰箱分类与拍照录入

在冰箱列表左滑食材，或点开详情，可标记「吃完了」或删除。吃完的食材不再参与找菜和临期提醒，可从右上角的「冰箱历史」恢复原来的那一份，放入日期、到期日和分类不变。误加的食材可直接删除，不进入历史；旧版已经移出的食材也不会补入历史。

冰箱可在「按临期」和「按分类」之间切换。「按分类」自动把已知食材归入水果、蔬菜、肉和蛋或主食，未匹配的归入「未分类」。右上角「管理分类」可新建、重命名或删除自定义分类；删除后食材保留并恢复自动归类。手动添加可按批选择分类，拍照确认和单份食材详情也可指定分类。水果快选包含蓝莓、西瓜、苹果等常见水果。

冰箱工具栏的「拍照识别」支持拍摄或通过系统照片选择器选图。Apple Vision 先在本机识别，单份录入无需联网或会员。读到一种食材或日期线索时直接进入单份核对，可编辑食材、生产日期、到期日及日期依据。包装到期日优先，其次按识别出的生产日期与唯一保质期推算。

提供联网识图的构建会在结果不明确时提供批量识图选项，单份核对页也可切换。批量识图使用已选的照片，核验云乐坊会员后显示预览和照片接收方。用户点「同意并识别」后才上传，可编辑和勾选食材，再一次加入冰箱。未开通会员也可用同一张照片按一份食材录入。服务及启用方式见[冰箱 AI 识图](../../docs/dev/ios-fridge-vision.md)。

已核对的常见蔬果按种类给出完整冷藏与切开后的食用计划，可调整购买／切开日期；未覆盖种类明确使用既有通用天数参考。手动添加也有水果快选和食用时间建议。列表与本地提醒区分建议日期与包装日期，通知仍需主动开启。支持范围、建议来源与新字段的分发条件见[方案记录](../../docs/decisions/0018-fridge-photo-intake.md)。

## iCloud 同步的结构（CloudKit schema）

私人菜谱源码以最新 main 集成后的代码检查、Web/Swift 文件往返和 iPhone/iPad 模拟器测试作为合并条件。五模型生产结构、同账户跨设备读写，以及构建 6 的离线新增和修改 / 删除冲突已有[真实生产证据](../../docs/dev/ios-production-sync-2026-10-24.md)。维护者随后决定，剩余验收改用模拟器，不再要求真机；覆盖范围和不能由本地测试证明的账号行为见[模拟器验收记录](../../docs/dev/ios-simulator-acceptance-2026-10-24.md)。文件协议见[私人菜谱与文件迁移](../../docs/dev/private-recipes.md)。

收藏、浏览记录、做菜偏好、冰箱食材和分类、私人菜谱用 SwiftData 存，登录 iCloud 时通过容器 `iCloud.fun.yunle.cook` 同步。TestFlight 和 App Store 版本用 CloudKit 的 **Production** 环境，结构要先在 Development 环境建好，再手动部署过去：

1. 用 Xcode 在**真机**上跑 Debug 版（已登录 iCloud）。第一次启动会调用 `initializeCloudKitSchema()` 把 `CD_Favorite`、`CD_HistoryEntry`、`CD_Preferences`、`CD_FridgeItem`、`CD_PrivateRecipeRecord` 和 `CD_FridgeCategory` 建到 Development，首屏会多等几秒；日志里看到「已在 Development 环境建好 CloudKit 结构」就是成功了。版本 4 添加冰箱记录的可选生产日期、日期依据与储存建议；版本 5 新增分类及食材上的可选分类键；版本 6 给 `CD_FridgeItem` 添加可选的 `CD_consumedAt`。之前初始化过旧版本的设备也会重新初始化。模拟器和 Release 构建不会跑这一步（见 `Cook/Model/CloudKitSchema.swift`）。
2. 打开 [CloudKit Console](https://icloud.developer.apple.com/dashboard/) → `iCloud.fun.yunle.cook` → Development → Record Types，确认这几个类型和字段都在。
3. 点左下角 **Deploy Schema Changes…**，检查变更只有新增（类型、索引和对应的默认权限），再点 Deploy。Production 的字段之后只能加不能删改，部署前想清楚。
4. 在 Production → Record Types 确认当前六个模型的结构已经同步过去，再用同一 Production 构建验证两台设备之间的收藏、历史、偏好、冰箱食材和分类、私人菜谱读写，以及离线冲突、账号隔离和退出 iCloud 后的本地数据处理。冰箱验证应覆盖标记吃完、恢复和直接删除；旧版 App 不识别吃完状态，可能仍把记录显示在库存中。记录版本、设备、环境、操作与观察结果；没有实际证据的项目保留为未验证。

改了 `@Model` 的字段时：把 `CloudKitSchema.version` 加一，真机 Debug 启动一次，然后重复第 2–4 步。如果在 Console 里 Reset 了 Development 环境，用启动参数 `-cloudkit.schemaInitialized 0` 让开发版重新建一次。

## 上架前 P0 验收

隐私政策正文维护在 [`docs/privacy.md`](../../docs/privacy.md)，由 XcodeGen 直接作为资源打包；修改正文后要重新构建 App。设置、统计同意页和意见反馈页都能离线打开政策。统计使用独立的同意记录，默认关闭，旧版默认开启不算用户同意；无反馈服务配置时不展示统计开关。

`CookTests` 覆盖同意迁移、撤回后的请求取消、收藏保存失败回滚与幂等重试、导入失败的原子回滚。`CookUITests` 使用独立同意记录和内存数据库，不读写用户数据、不发送反馈请求；覆盖正常收藏、连续失败重试、隐私政策入口和同意状态重启保留，以及拒绝统计后添加和移出冰箱食材。

2026-10-23 的生产检查记录与尚待完成的验收见 [iOS P0 验证记录](../../docs/dev/ios-p0-validation.md)。

## 反馈与异常监控

帮助与反馈使用 YunleFeedback（Support 产品 `cook`）。私密工单链接仅由用户保存。自动异常摘要独立授权，默认关闭。开启后按限额上报崩溃、卡顿、版本及构建位置，不含账号、业务正文和完整堆栈。关闭会清除待发摘要。本地 Archive 后校验 UUID 并保留主程序 dSYM。提交审核前同步核对隐私说明和 App Store 数据披露。
