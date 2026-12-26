# 云食册 Android

原生 Android 客户端（Release 包名 `fun.yunle.cook`，Debug 包名 `fun.yunle.cook.debug`，`minSdk = 26`，`targetSdk = 36`）。`:app` 使用 Kotlin、Jetpack Compose、Navigation 3 和 Room，`:core` 是纯 Kotlin/JVM 模块，与 Web、iOS 共用菜谱数据及测试样例。

相关文档：[Android 路线图](../../docs/dev/android-roadmap.md) · [三端共享契约](../../docs/dev/cross-platform-core-ci.md) · [Android 隐私政策](../../docs/privacy-android.md) · [用户协议](../../docs/terms.md) · [App Links 配置](../../docs/dev/docs-site.md#android-app-links) · [旧版食用手册的数据迁移](../../docs/dev/android-startup-2026-11-06.md#旧版食用手册的数据迁移)

## 构建与校验

环境要求：JDK 21、Android SDK Platform 37.2、Build Tools 37.0.0、Blender 4.4（CI 固定版本；本机 Blender 5.3 亦可构建，不在 `PATH` 或 macOS 标准位置时可用 `COOK_BLENDER` 指定）。Gradle、AGP 与 Kotlin 版本由 Wrapper 和 Version Catalog 固定。

在仓库根目录运行：

```sh
pnpm install --frozen-lockfile
pnpm convert
cd apps/android
./gradlew :core:test :app:testDebugUnitTest :app:assembleDebug :app:assembleRelease :app:bundleRelease
```

产物路径：

- Debug APK：`apps/android/app/build/outputs/apk/debug/app-debug.apk`
- Release APK（启用 R8 与资源压缩）：`apps/android/app/build/outputs/apk/release/app-release.apk`（未签名构建为 `app-release-unsigned.apk`）
- Release AAB：`apps/android/app/build/outputs/bundle/release/app-release.aab`

16 KiB 原生库 ELF 对齐校验（仓库根目录运行）：

```sh
python3 scripts/qa/verify-android-elf-alignment.py <path.apk> <path.aab>
```

首次干净构建会从 CDN 下载并校验展柜素材与通用餐盘，并用与 iOS 相同的 `CloudKitchen.usdz` 生成 Filament 所需的 GLB。更新展柜素材时在仓库根目录导出并同步清单与 CDN（详见[展柜素材发布流程](../../docs/dev/ios-showcase-assets.md#发布与更新)）：

```sh
blender -b --factory-startup --python-exit-code 1 --python scripts/export-android-scenes.py
```

## 构建开关与环境变量

| 开关 / 环境变量                                                   | 默认值                                          | 说明                                                                                                                                                                                                                                                    |
| ----------------------------------------------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `-Pcook.distribution=play\|direct`                                | `play`                                          | `play` 为 Google Play 合规模式，不含 `REQUEST_INSTALL_PACKAGES` 权限与自更新代码；`direct` 启用网页会员结账与 `fun.yunle:updater:0.1.0` 自更新，配合 [`.github/workflows/release-android.yml`](../../.github/workflows/release-android.yml) 发布到 R2。 |
| `-Pcook.update.manifest-url` / `COOK_ANDROID_UPDATE_MANIFEST_URL` | `https://dl.yunle.fun/cook/android-latest.json` | 仅 `direct` 生效；主清单不可用时回退 GitHub Releases API。                                                                                                                                                                                              |
| `-Pcook.online.ai=on\|off`                                        | Debug `on` / Release `off`                      | 统一控制联网智能找菜、AI 分步指导与冰箱批量识图，满足应用商店合规要求。                                                                                                                                                                                 |
| `-Pcook.fridge.vision=on\|off`                                    | 跟随 `cook.online.ai`                           | 冰箱批量识图开关；需同时开启 `cook.online.ai` 才生效。                                                                                                                                                                                                  |
| `-Pcook.pro.store=on\|off`                                        | `off`                                           | 无登录 Cook Pro 永久买断与免费额度守卫（冰箱 12 份、私房菜 3 道、特色展柜 1 道）。仅限 `play` 分发，不能与 `direct` 同时启用。                                                                                                                          |
| `-Pcook.play.billing=off\|sandbox\|production`                    | `off`                                           | Google Play 会员账本环境；仅限 `play` 分发。                                                                                                                                                                                                            |
| `-Pcook.play.licenseTestSideload=true`                            | `false`                                         | 仅限 `play` + `sandbox` 的许可测试人员侧载联调。                                                                                                                                                                                                        |
| `-Pcook.wechat.login=true`                                        | `false`                                         | 引入微信 OpenSDK 并注册包可见性与回调 Activity（默认构建不含）。详见[共用微信账号契约](../../docs/dev/ios-wechat-login.md)。                                                                                                                            |
| `-Pcook.wechat.signup=true`                                       | `false`                                         | 开启微信注册流程；需同时开启 `cook.wechat.login=true`。                                                                                                                                                                                                 |
| `-Pcook.wechat.app-id`                                            | `wxce6c7405dd756b9d`                            | 联调环境独立微信应用的公开 AppID（AppSecret 由服务端管理）。                                                                                                                                                                                            |
| `-Pcook.fridge.produce-model=bundled`                             | 按需下载                                        | 默认在 App 内下载约 25 MiB TinyCLIP 模型；设为 `bundled` 时打包 `assets/android/produce/classifier.onnx` 实现首装即离线分类。                                                                                                                           |
| `COOK_FEEDBACK_URL`（或 `-Pcook.feedback.url`）                   | 空                                              | 正式反馈接口，例如 `https://api.yunle.fun/cook-feedback`。Debug 使用独立测试队列。                                                                                                                                                                      |
| `COOK_ANDROID_APP_FILING_NUMBER`                                  | 空                                              | 国内分发所需的 APP 备案号（格式须以 `A` 结尾）。                                                                                                                                                                                                        |

## 签名与分发

通过环境变量提供签名凭据：`COOK_ANDROID_KEYSTORE_PATH`（绝对路径）、`COOK_ANDROID_KEYSTORE_PASSWORD`、`COOK_ANDROID_KEY_ALIAS`、`COOK_ANDROID_KEY_PASSWORD`。正式分发加上 `-Pcook.signing.required=true`，配置缺失会直接中止构建。

```sh
cd apps/android

# 直装 Release APK（使用直装签名密钥）
./gradlew :app:assembleRelease -Pcook.distribution=direct -Pcook.signing.required=true --no-daemon --no-configuration-cache

# Google Play 测试轨道 AAB（使用 Play 上传密钥）
./gradlew :app:bundleRelease -Pcook.distribution=play -Pcook.play.billing=sandbox -Pcook.signing.required=true --no-daemon --no-configuration-cache

# 启用微信登录与注册的 Release APK
./gradlew :app:assembleRelease -Pcook.wechat.login=true -Pcook.wechat.signup=true -Pcook.signing.required=true --no-daemon --no-configuration-cache
```

分发前检查：

- 使用 `apksigner verify --print-certs` 核对 APK 证书，使用 `bundletool validate --bundle=<path.aab>` 校验 AAB。
- App Links 需在站点 `/.well-known/assetlinks.json` 登记实际安装包的签名 SHA-256 指纹：菜谱分享使用 `cook.yunle.fun`，浏览器登录与会话交接使用 `cook.yunyoujun.cn`（详见[站点关联配置](../../docs/dev/docs-site.md#android-app-links)）。
- 16 KiB 运行验收使用 Android 16（API 36）ARM64 16 KiB 系统镜像，确认 `adb shell getconf PAGE_SIZE` 返回 `16384` 并关闭页面大小兼容模式。

## 功能概览

| 模块                 | 主要能力                                                                                                                                                                            |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 找菜与云厨房         | 列表快选与 Filament 3D 云厨房共用筛选条件、本机整句解析、忌口与常备调料；支持随机翻卡与宽屏双栏浏览。                                                                               |
| 菜谱分享             | 与 Web、iOS 共用 `https://cook.yunle.fun/recipes/share/?id=…` 链接及系统分享面板，加载前或未收录时可跳转网页查看。                                                                  |
| 厨房工作台与做菜足迹 | 备料清单、份数联动、可恢复计时器（精确闹钟 + 备用提醒）、图文全屏查看；记录做过与学会状态，支持拿手菜徽章册与离线 3D 展柜。                                                         |
| 冰箱管理             | 分类管理、消耗历史与恢复、临期提醒；拍照/选图优先离线识别包装文字与 22 类蔬果，开启联网 AI 时支持批量识图确认入库。                                                                 |
| 账号、AI、备份与反馈 | `fun.yunle:auth:0.6.0` 浏览器登录与显式云同步、按渠道区分会员/Cook Pro、本机 JSON/ZIP（含私房菜视频）备份与换机、个人词典导入导出、`support.yunle.fun` 原生故障上报与脱敏诊断摘要。 |
