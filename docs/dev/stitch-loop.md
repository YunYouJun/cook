# Stitch Loop 接入与指标规范

本文件定义 `YunYouJun/cook` 接入 Google Labs **Stitch Loop** 的作用域边界、核心指标与反指标、上下文投喂规范及 PR Review Gate，供人类维护者、Stitch Loop 与本地编程 Agent 共用。

> 当前状态：**已启用**（2027-01-02 已接入云端 Workspace、4 个 `CREATE_SUGGESTIONS` Loop 与指标/护栏 Context）。
>
> - **Workspace**：`Cook`（`workspaces/ed6de8ee-1e22-43c4-8ea4-f97f0370de05`，组织 `YunYouJun`，仓库 `YunYouJun/cook`）
> - **已启用 Loops**：`kQvb8bO4ZlE`（Security）、`Uten05UbSVY`（Performance）、`UPRM-Y9SMPE`（Accessibility）、`ZJ7D-6Re2Ck`（做菜主路径漏斗，限定 `apps/web/` 与 `docs/`）
> - **已上传 Context**：`c1e7a355-5091-40d7-91ad-93c03e0b16f7`（`repo-metrics-and-guardrails`）

## 1. 定位与首批范围

`YunYouJun/cook` 是公开 C 端产品（`cook.yunyoujun.cn` / `cook.yunle.fun`），具备完整的 Microsoft Clarity 漏斗埋点、单测与公开 CI，适合作为首批启用 Stitch Loop 的试点仓库。

**允许范围（首批试点）**

- `apps/web/`（Nuxt 4 CSR + Ionic UI）的界面交互、性能、无障碍与安全改进。
- `docs/` 产品落地页与开发文档（含指标说明、使用指南）。
- `test/` 中与 Web 改动直接相关的单元测试。

**禁止边界（Guardrails）**

- 不得擅自修改 `apps/ios/`、`apps/android/` 原生端代码。
- 不得单端修改需 Web / iOS / Android 三端同步的 `packages/cook/` 核心逻辑（推荐、搜索、相克、句式识别、膳食约束）；若确需调整，必须人工按 `skills/cross-platform-sync/SKILL.md` 跨端同步。
- 不得修改或复用 `packages/data/recipe.csv` 中已有的永久 `id` 列（收藏、反馈与搜索信号均以此为主键）。
- 不得删除 `apps/web/public/sw.js`（旧版 Workbox 迁移脚本，用于注销老访客的 2025 年缓存并刷新页面）。
- 不得破坏离线可用能力（Dexie IndexedDB 收藏、历史、偏好与离线菜谱访问）。

## 2. 核心指标与反指标体系

指标细节以 [Microsoft Clarity 网站统计](./analytics.md) 和 [注册来源记录与发布](./acquisition.md) 为单一事实来源；Stitch Loop 统一采用以下口径评估改动：

### 北极星与主漏斗（Microsoft Clarity Project `ks1ebw03i5`）

主漏斗顺序：`view_cook` → `select_ingredients` → `view_results` → `view_recipe_detail` → `click_recipe_video`。

| 类别       | 指标 / 事件                                   | 口径说明                                                            | 目标方向       |
| ---------- | --------------------------------------------- | ------------------------------------------------------------------- | -------------- |
| 主漏斗     | `view_cook`                                   | 做菜页进入可见状态（排除 Ionic 缓存后台页）                         | 稳定基准       |
| 主漏斗     | `select_ingredients`                          | 可见做菜页从空选材变为非空（含恢复已有选材）                        | 提升触达       |
| 主漏斗     | `view_results`                                | 已展开、进入视口、加载完成且存在推荐结果                            | 提升转化       |
| 主漏斗     | `view_recipe_detail`                          | 菜谱详情弹层真实展示（`did-present`）                               | 提升转化       |
| 主漏斗     | `click_recipe_video`                          | 点击外部菜谱做法（代表点击意图，非播放完成）                        | 提升转化       |
| 辅助检索   | `parse_query`                                 | 输入框按整句识别出条件（仅列食材不计）                              | 提升成功率     |
| 获客归因   | `firstTouch` / `registerTouch`                | `localStorage`（30 天）/ `sessionStorage`，排除自有域名与 `/auth/*` | 提升归因完整率 |
| 工程与体验 | Web Vitals（LCP / INP / CLS）、A11y、依赖安全 | 首屏加载、交互响应、键盘/读屏可达性与安全审计                       | 持续改善       |
| 数据健康   | `pnpm audit:loop`                             | 校验 `recipe.csv`、fixture 漂移、视频 ID 与搜索评测                 | 零回归         |

> Clarity 智能事件卡展示的是「包含该事件的会话数」，**不能**直接等同于严格顺序转化率；评估 `Reflect` 阶段时须区分相关性与因果性（排除节假日流量、推广活动等外部干扰）。

### 反指标与隐私红线

- **反指标**：`results_empty`（空结果率）或 `parse_query_empty`（整句未识别率）上升；阻断 Clarity 域名后做菜主流程异常；首屏或列表滚动出现明显卡顿。
- **隐私红线**：
  - 严禁调用 Clarity `identify`，严禁上报用户 ID、邮箱、自由输入、食材名或自建菜谱内容。
  - 严禁移除 `body` 上的 `data-clarity-mask="true"`。
  - 严禁在 `/auth*` 或携带 `ticket` / `code` / `state` / `access_token` 等凭证参数的 URL 上加载统计脚本，导航至此类 URL 前须保留 Clarity `stop` 保护。
  - 不得伪造“已同意”的隐私同意信号，保留对 Do Not Track / Global Privacy Control 的尊重。

## 3. 推荐开启的 Loops（控制在 2–3 个，互不重叠）

1. **Evergreen Loops（开箱即用，低回归风险）**
   - **Security**：依赖安全审计、XSS / URL 校验与敏感参数泄漏防护。
   - **Latency**：`apps/web` 首屏包体积、渲染与推荐列表响应优化。
   - **Accessibility**：键盘焦点、语义按钮、对比度与移动触控区域（`>= 44px`）。
2. **Custom Loop（做菜主路径漏斗）**
   - Objective 建议表述（结果导向，不预设具体实现方案）：
     > Reduce user friction across Cook's primary web cooking flow (`/` and `/random`) from ingredient selection and sentence query parsing through viewing recipe results and recipe detail modals, while preserving offline Dexie storage, Clarity privacy masking, and strict `apps/web`-only scope.
3. **可选原型模板**：`ui-prototyping`（用于在 Stitch Canvas 上评审主路径改版方案）。

## 4. 上下文投喂规范（Orient）

向 Stitch Loop 上传辅助上下文（`stitch create context`）时，遵循以下规则：

- **只传原始、脱敏数据与中性描述**：例如脱敏后的 Clarity 漏斗聚合计数、`pnpm audit:loop` / `pnpm eval:search` JSON 报告，描述数据本身（`"Anonymized Clarity funnel counts and search eval report"`）而非预设结论。
- **标明结构化 Schema**：便于解析器正确读取指标字段与时间窗口。
- **禁止上传**：含用户邮箱、UID、完整回调 URL、自建菜谱正文或原始搜索自由文本的数据。

## 5. 日常查询与管理命令

> 注：在 Stitch CLI `v0.14.2` 中，若高层命令 `stitch find workspaces` / `stitch status --flow=loop` 返回 `HTTP 404`，请改用以下 `stitch api`（`v2alpha`）命令配合 `STITCH_API_KEY` 直接操作。在 zsh 中引用含冒号路径时须加花括号（如 `"workspaces/${WS}:addRepository"`）。

```bash
WS="ed6de8ee-1e22-43c4-8ea4-f97f0370de05"

# 查看当前 Workspace、Loops 与 Contexts
stitch api "workspaces/${WS}" --format json
stitch api "workspaces/${WS}/goals" --format json
stitch api "workspaces/${WS}/contexts" --format json
stitch api "workspaces/${WS}/insights" --format json
```

## 6. PR Review Gate

所有由 Stitch Loop 发起的 PR 均须经过人工审批，**禁止自动合并**：

- **必过检查**：
  - `pnpm lint`
  - `pnpm typecheck`
  - `pnpm test -- --run`
  - `pnpm build`
  - 若触及菜谱数据或推荐相关文件，加跑 `pnpm validate` 与 `pnpm audit:loop`。
- **视觉验收**：凡涉及 UI 改动，须附同场景、同视口的改版前后对比截图（兼顾浅色 / 深色与移动端视口）。
- **证据检查**：PR 描述须说明触发信号（Why）、改动范围是否严格限定于 `apps/web` / `docs`、以及反指标（`results_empty`、`parse_query_empty`、隐私遮罩）核对结果。
- **提交规范**：PR 标题与提交信息统一使用英文 Conventional Commits。
