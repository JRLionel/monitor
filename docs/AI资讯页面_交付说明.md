# AI 资讯四页移植 · 交付说明

> 交付日期：2026-12-02
> 目标：把 AIHOT 的「精选 / 全部 AI 动态 / 热点榜 / AI 日报」四个页面移植进 HotPulse（monitor）现有 Web。
> 上游文档：[接口契约](AI资讯页面_接口契约.md)、[信息源体系改造方案](信息源体系改造方案.md)、[优化改造技术方案](优化改造技术方案.md)。

---

## 一、交付结果一览

| 页面 | 数据来源 | 核心能力 |
|---|---|---|
| **精选** | `GET /api/news/selected` + `/stats` + `/hot` | 统计条、热点横条（前 5 事件）、按天分组时间线、分数/分级徽标、推荐理由折叠、手动刷新 |
| **全部 AI 动态** | `GET /api/news/all` | 标题摘要搜索（debounce）、信源过滤、最新/分数排序、分页 |
| **热点榜** | `GET /api/news/hot` + `/events/:id` | NO.1 大卡 + NO.2-3 次卡 + NO.4-10 行、独立来源数徽标、热度公式说明 |
| **AI 日报** | `GET /api/reports/latest` `/` `/:id`、`POST /generate` | 报纸版式报头、概览、头条、编号条目、关注线索、往期切换、立即生成、邮件重发 |

导航已调整为：**精选 · 全部动态 · 热点榜 · AI日报**（默认首页为「精选」），其后保留原有：热点雷达 · 全网热榜 · 公众号订阅 · 搜索 · 模型服务 · 邮件通知。原有功能全部保留。

### 1.1 分类标签栏（与 AIHOT 对齐）

精选与全部动态共用同一条分类筛选位：**全部 / 一手 / 模型 / 产品 / 行业 / 论文 / 教程 / 观点**，同一时刻只能选一个（点「一手」清掉分类，点分类清掉「一手」）。

分类依据沿用 AIHOT `industry/taxonomy.ts` 的 `CATEGORIES` 定义，但**不是按信源或关键词规则切分**，而是由 AI 结构化判定（评分那一步同时输出 `category`）按下面的口径归类：

| 标签 | 本项目实现 | 归类依据（AIHOT guide） |
|---|---|---|
| 一手 | `source.tier = T1`（**信源属性**，不是内容分类） | 仅官方一手信源（官网/官方博客/机构）；后台信源页的 T1 即一手 |
| 模型 | `category = model_release` | 模型本身的发布、版本、权重开放、能力或价格变化，以及既有榜单上的模型成绩 |
| 产品 | `category ∈ {product_launch, tool_or_prompt}` | 可使用的产品/功能/应用/工具/API/平台/工程组件的发布更新；模型厂商发布的推理框架、算子库、硬件适配组件仍算产品 |
| 行业 | `category = industry_event` | 已发生的公司经营、融资并购、人事、合作、诉讼、政策、真实安全事故及调查进展 |
| 论文 | `category = research_paper` | 以新研究方法、实验设计与发现为核心的论文、技术报告、新基准或研究数据集 |
| 教程 | `category = tutorial_explainer` | 读者可以照着使用的方法、提示词、工具用法、工程实践复盘与技术讲解 |
| 观点 | `category = opinion_analysis` | 作者的解释、判断、主张、预测、评论或访谈观点 |
| 全部 | 不筛选 | `other` 类只出现在「全部」里 |

接口层用 `filter=all|firstParty|model|product|industry|paper|tutorial|opinion`；卡片上 T1 信源会显示「一手」标识。

**系统设置页（2026-12-02 追加）**：导航「模型服务」已改为「系统设置」，内含两个页签——
- **信源配置 → X 账号**：API Key（显隐/掩码/清除）+ 订阅账号列表（批量粘贴、去 `@`、去重、格式校验、上限 100）+ 固定请求地址（只读，无需填写）+ 保存 / 测试连接（真实请求 twitterapi.io，Key 无效返回 401 提示）。Key 与账号存 `Setting`（`x.apiKey` / `x.accounts`），Key 只以掩码返回。
- **模型服务**：沿用原有模型厂商与 Key 配置页面。

两个随四页一起交付的横切能力：

- **热点榜同题判定**：严格阈值快路径 → 粗召回（标题/中文标题相似度 ≥0.30 或共享版本号/专有名词）→ AI 批量复核 same/different（7 天缓存）→ 低置信度决定还需独立词法证据；事件成立仍需 ≥2 条、≥2 个信源。无事件时页面自动降级展示「单条热门」，不再空白。
- **信源管理**（精选页「信源」面板）：启停信源、单源「立即抓取」、新增 RSS 源、删除；列表展示 tier、间隔、最近成功时间、失败次数与错误、条目数/入选数；精选页统计条下常驻健康摘要「N 个信源 · M 个抓取异常」。
- **原文核验**（AI 日报）：头条与条目带核验徽标「已核验 / 部分核验 / 未核验」，核验项为标题相似度、发布日期偏离、关键数字命中；可用 Setting `report.verifyDisabled=true` 关闭。

## 二、数据链路

```
35 个公开 AI 资讯 RSS（AIHOT 示范 18 + 扩充包 17，免 Key）
        │  每 5 分钟抓一次到期信源（条件请求 ETag/Last-Modified，单源失败独立退避）
        ▼
SourceItem（一律按 URL 归一化身份判重，status=pending）
        │  AI 判定（可选：需模型 Key；无 Key 时条目不消耗、保持 pending）
        ▼
scored / rejected（中文标题、摘要、推荐理由、分类、标签、0-100 分）
        │  分级门槛：T1 60 · T1_5 65 · T2 76 → isSelected
        ├──▶ 精选 / 全部动态
        │  跨源近似聚类（同样的标题/摘要 + 数字冲突守门）→ SourceEvent
        ├──▶ 热点榜（热度 = 独立来源数加权 × 24h 半衰）
        ▼
北京日窗口内已入选条目 → AI 日报（模型只写 2–3 句总述，数字/专名必须出现在条目中否则模板兜底）
```

**新增数据模型（4 张表，已迁移）**：`Source`（信源注册表：kind/tier/参与方式/间隔/健康）、`SourceItem`（条目与 AI 判定结果）、`SourceEvent`（事件与热度）、`DailyReport`（每日成刊）。

## 三、需要你配置的 API（重点）

### 3.1 必需（不配则四页只有「采集」，没有「精选/日报」）

| 配置项 | 用途 | 获取方式 | 配置位置（二选一） |
|---|---|---|---|
| **大模型 API Key**（三选一即可） | 精选判定、中文标题摘要、推荐理由、日报总述 | [DeepSeek](https://platform.deepseek.com/api_keys) / 小米 MiMo / OpenCode Go | ① 页面「模型服务」里直接填并选中（推荐，立即生效）；② `server/.env` 的 `DEEPSEEK_API_KEY` / `MIMO_API_KEY` / `OPENCODE_API_KEY` |

- 模型按 **调一次判定** 计费：18 个源正常每天新增约 20–60 条，即每天约 20–60 次短请求（输入约 1–4k token/条），成本很低。
- 不配置时的行为：条目**保持 pending 不丢失**，页面显示空态；配好 Key 后下一轮（≤10 分钟）自动补判，无需重新采集。

### 3.2 无需配置（四页本身）

- **RSS 抓取不需要任何 Key**：35 个公开 AI 资讯源（示范 18 个 + 扩充 17 个，见 `server/src/services/news/sourcePack.ts`）直接可抓；扩充源均经 `server/scripts/check-news-feeds.ts` 用项目解析器实测（HTTP 200 且能读出 ≥10 条）。
- 备选 RSS 源可随时增删：页面「精选 → 信源」面板可启停、单源立即抓取、新增或删除。
- **信源扩充包（2026-12-02 追加）**：在示范 18 个之外新增 17 个实测可解析源（合计 35 个，免 Key），定义在 `server/src/services/news/sourcePack.ts`：

| 类别 | 信源 |
|---|---|
| 官方一手（T1，5 个） | Google AI Blog、Qwen Blog、TensorFlow Blog、Microsoft AI、AWS News |
| 中文科技媒体（T2，5 个） | IT之家、36氪、钛媒体、雷峰网、少数派 |
| 深度 Newsletter/分析（T2，5 个） | One Useful Thing、AI Snake Oil、Ben Evans、SemiAnalysis、Pragmatic Engineer |
| 社区高信号（T2，2 个） | Hacker News 高分（≥100 分）、Hacker News Best |

  选源方法：`cd server && npx tsx scripts/check-news-feeds.ts` —— 用项目自己的 RSS 解析器实测「HTTP 200 且能读出条目」，不再凭 HTTP 码猜源。

### 3.3 可选 / 与四页无关

| 配置项 | 说明 |
|---|---|
| `TWITTER_API_KEY` | 仅「热点雷达」的 Twitter 采集用，与四个新页面无关 |
| SMTP 发件账户 + 收件人 | 仅「AI 日报 → 重发邮件」「每轮巡检简报」用；在页面「邮件通知」里配置 |
| 阿里云 EnhancedSearch MCP Key | 仅「搜索」页的联网搜索测试用，四页不依赖 |

## 四、运行方式

```bash
# 1) 数据库迁移（本次新增 4 张表）
cd server && npx prisma migrate dev

# 2) 启动后端（首次启动会自动导入 35 个 AI 资讯 RSS 信源：示范 18 + 扩充 17）
cd server && npm run dev

# 3) 启动前端
cd client && npm run dev
# 打开 http://localhost:5173 ，默认落在「精选」

# 可选：立即触发一次抓取（页面「精选 → 立即刷新」等价）
curl -X POST http://localhost:3001/api/news/refresh
```

> 抓取节奏：每 5 分钟抓到期信源；AI 判定有积压时**每分钟推进一批**（单批 120 条、并发 2），首批内容通常 1 分钟内出现；热点榜在判定推进后每 5 分钟重算；AI 日报每天北京时间 09:00 出刊，错过的期次与「空刊」会自动补生成。

### 4.1 运维参数与第一次部署的预期

| 变量 | 默认 | 说明 |
|---|---|---|
| `NEWS_ANALYZE_PER_RUN` | 120 | 单次判定最多处理多少条 |
| `NEWS_ANALYZE_DAILY_LIMIT` | 300 | 每日 AI 判定调用上限（护栏，防止首导历史存量烧钱） |

- **旧文不刷屏**：发现时已发布超过 48 小时的条目（首次导入的存量、迟到的旧帖）标记为 `backfill`，不进精选/热点/日报、也不送 AI 判定。所以首次部署只会看到最近 48 小时的内容，这是预期行为。
- 首次抓取可能导入数百条候选，但其中只有最近 48 小时的条目会进入判定队列（示例：230 条导入 → 74 条进入判定）。
- 海外源在部分网络下会超时（如 HuggingFace / NVIDIA / Mistral），信源面板会显示失败原因并按退避重试，不影响其他源。

## 五、验证记录（本次交付实测）

| 验证项 | 方式 | 结果 |
|---|---|---|
| 服务端类型检查 | `cd server && npx tsc --noEmit` | ✅ 通过 |
| 服务端测试 | `cd server && npx vitest run` | ✅ 7 文件 / 115 通过 / 11 跳过 |
| RSS 解析单测 | `newsIngest.test.ts` | ✅ 19 用例（RSS2.0/Atom/RDF、时区、guid 回退） |
| 判定/热度/日报单测 | `insight.test.ts` | ✅ 28 用例（热度半衰、北京日窗口、grounded、数字守门） |
| 采集端到端 | 本地 RSS 夹具 + 临时库副本 | ✅ 2 源 9 条入库，条件请求 304 生效 |
| 判定→精选 | 模拟判定写入 | ✅ 7 条入选 |
| 事件聚类→热点榜 | 跨源重复条目 | ✅ 1 事件 / 2 来源 / heat=24 |
| AI 日报 | `generateDailyReport` + API | ✅ success，6 条，头条第 1 位，模板总述兜底 |
| 全部 API | curl 逐个端点（含 404） | ✅ 契约字段全部一致 |
| 信源管理 API | 临时库 + 本地夹具源，curl 全端点 | ✅ 列表/新增/启停/单源抓取/删除、400/404/409、级联删除全部符合契约 |
| 原文核验 | 本地文章页真实 HTTP | ✅ verified / partial（页面日期漂移 30 天）/ unverified（404）三态正确 |
| 日报核验集成 | `generateDailyReport` + 真实模型 | ✅ 头条与条目写入核验状态；总述 generatedBy=ai |
| 跨语言聚类 | 中英文同题夹具 | ✅ 中英两篇 GPT-5.5 聚为 1 个事件；误连回归用例通过（14 个用例） |
| 热点榜同题复核 | 真实 dev.db 快照（129 条 scored / 13 源） | ✅ 事件 0 → 3（Amazon Ergo 3 源、Google 搜索改造、Valve 取消活动）；误合并被守门拒绝 2 对 |
| 热点榜兜底 | 事件为空时的接口/页面 | ✅ `/api/news/hot` 返回 `fallback`，页面降级展示单条热门 |
| 信源扩充包 | `check-news-feeds.ts` 真实探测 + 临时库 | ✅ 17/17 幂等导入；抽样 Google AI Blog / IT之家 / HN 高分实抓 20+30+17 条入库 |
| X 配置 API | 临时库 + curl 全端点 | ✅ 空配置/保存账号/掩码返回/清除 Key/非法账号 400 全符合契约 |
| X 连接测试 | 真实请求 twitterapi.io（假 Key） | ✅ 返回 `ok:false`「Key 无效或无权限（HTTP 401）」+ latency，未抛 500 |
| 前端构建 | `cd client && npm run build` | ✅ 通过（581 kB，仅既有 chunk 体积提示） |
| 首启吞吐与积压 | 真实 dev.db（230 条候选） | ✅ 判定与抓取解耦后按分钟推进；旧文 156 条归档不判定，48h 内 74 条进入判定 |
| 日报补刊 | 真实数据 | ✅ 错过的 12/01 期自动补生成（4 条、AI 总述），空刊在有入选后补生成 |

## 五·补、海外信源阻断与替代方案（2026-12-02 定稿：已采用 B 方案）

**背景**：18 个信源中曾有 5 个持续报 `请求超时` / `网络请求失败 (ECONNRESET)`。实测确认不是代码问题，而是当前网络对站点的阻断：

| 站点 | 直连表现 | 判定 |
|---|---|---|
| Google Research | DNS 正常但 TCP 超时 | IP 级封锁 |
| Hugging Face | TCP 通、TLS 握手被 reset | SNI 阻断 |
| NVIDIA Blog | TCP 通、TLS 阶段 reset | SNI 阻断 |
| Import AI (Substack) | DNS 返回异常地址、TCP 超时 | DNS 污染 |
| Mistral AI | DNS 异常 + TLS 超时 | DNS 污染 |

**已落地方案（B：换源，不依赖代理）**：

| 被阻断源（已停用，保留历史条目） | 替代源（可直连） | 分级 |
|---|---|---|
| Google Research | Apple Machine Learning · `machinelearning.apple.com/rss.xml` | T1 |
| Hugging Face Blog | The Gradient · `thegradient.pub/rss/` | T2 |
| NVIDIA Blog | IEEE Spectrum · AI · `spectrum.ieee.org/feeds/topic/artificial-intelligence.rss` | T2 |
| Mistral AI | Synced Review · `syncedreview.com/feed/` | T2 |
| Import AI | Interconnects · `www.interconnects.ai/feed` | T2 |

- 代码位置：`server/src/services/news/seed.ts`（`NEWS_SOURCE_SEEDS` 已替换，`RETIRED_SOURCE_SLUGS` 启动时自动停用旧源，**不删数据**）。
- 实测：无代理直连抓取 18 个源，**失败 0 个、新增 85 条**；18/18 源 `failCount=0`。
- 旧源不删除：历史条目与已出刊日报仍可回溯；将来若有了可用代理/镜像，在信源面板点「启用」并改回原地址即可恢复。

**代理降级为可选**：`server/.env` 与 `.env.example` 里的 `HTTP_PROXY`/`HTTPS_PROXY` 已注释，当前不需要代理；新增被墙源时可再打开（axios 原生读取，无需改代码）。

**排查命令**：

```bash
# 直连 vs 代理 对比（把 URL 换成目标源）
curl -sS -o /dev/null -m 15 -w "direct=%{http_code}\n" https://huggingface.co/blog/feed.xml
curl -sS -o /dev/null -m 15 --proxy http://127.0.0.1:7897 -w "proxy=%{http_code}\n" https://huggingface.co/blog/feed.xml
```

## 六、已知限制（后续可迭代）

1. **同题判定仍非语义检索**：现在是「字面快路径 + 粗召回 + AI 复核」；改写幅度极大、又没有共享专名/版本号的报道仍可能漏合（保守策略：宁可漏合也不误合）。AI 复核首轮约 30–40 秒、每轮最多 40 对（≈$0.004/轮），决定缓存 7 天，缓存命中后重跑免费。彻底解法是向量语义召回（方案 P1）。
2. **核验覆盖有限**：原文核验受目标站反爬/超时影响，海外站常落到「未核验」；纯 JS 渲染页与超长正文（截 5000 字后）可能判 partial。可用 Setting `report.verifyDisabled=true` 关闭，避免拖慢出刊。
3. **热度口径简化**：以"独立来源数 + 条目数 × 24h 半衰"计，未纳入互动量（RSS 源本身没有互动数据）。
4. **聚类计算为 O(n²)**，单轮取近 7 天最多 500 条候选；规模变大后需转向量或分桶。
5. **SSRF 白名单**：RSS 地址来自后台配置，当前与既有 `http.ts`/热榜层一致未做主机白名单（个人本地部署可接受，公网部署前需补）。
6. **外网依赖**：18 个源已全部替换为当前网络可直连的源；若你的网络环境变化导致某个源不可达，它会按 [15,30,60,120,240] 分钟退避并在第 5 次失败后自动停用，不影响已入库内容与页面（信源面板会标注「可能需要代理」）。实测约 13/18 个源可直连。
7. **精选条数偏少是设计使然**：门槛 T1 60 / T1.5 65 / T2 76 沿用 AIHOT 的严格口径，且 AI 判定按条计费；如果希望精选更宽，先按 `docs/selection.md` 用金标校准再调门槛，不要凭感觉改数字。

## 七、改动文件清单

**后端（新增）**
- `server/prisma/schema.prisma`（+4 模型）、`server/prisma/migrations/20261202010730_aihot_news_pages/`
- `server/src/services/news/`：`types.ts`（共享契约）、`url.ts`、`rss.ts`、`seed.ts`、`ingest.ts`、`sourceAdmin.ts`（信源管理）、`sourcePack.ts`（扩充包 17 源）
- `server/src/services/insight/`：`heuristics.ts`（含跨语言聚类桥接）、`chat.ts`、`score.ts`、`hot.ts`、`daily.ts`、`verify.ts`（原文核验）
- `server/src/routes/news.ts`、`server/src/routes/reports.ts`、`server/src/routes/x.ts`（X 配置）
- `server/src/services/x/config.ts`（Key/账号存取、校验、连接测试）
- `server/src/__tests__/`：`newsIngest.test.ts`、`insight.test.ts`、`newsSources.test.ts`、`verify.test.ts`、`insight-crosslang.test.ts`、`xConfig.test.ts`（共 6 个新测试文件）
- `server/scripts/e2e-news.ts`（本地端到端验证脚本）、`server/scripts/check-news-feeds.ts`（候选 RSS 可解析性探测）

**后端（修改）**
- `server/src/index.ts`：挂载 `/api/news` `/api/reports`、启动导入 18 信源、每分钟资讯流水线（抓取→判定→聚类→09:00 出刊）
- `server/src/__tests__/aiRelevance.test.ts`：修正既有"无 Key fallback"用例受本机已存模型 Key 影响的问题（mock 配置读取）

**前端（新增）**
- `client/src/components/news/`：`NewsCard.tsx`、`SelectedFeed.tsx`、`AllFeed.tsx`、`HotRanking.tsx`、`DailyReport.tsx`、`SourcePanel.tsx`、`sourceHealth.ts`、`common.tsx`、`format.ts`

**前端（修改）**
- `client/src/components/system/`：`SystemSettings.tsx`（系统设置双页签）、`XSourceConfig.tsx`（X 账号配置）
- `client/src/App.tsx`：导航前插四项、默认首页改「精选」、四个渲染分支、「模型服务」改为「系统设置」
- `client/src/services/api.ts`：追加 `newsApi` / `reportsApi` 与 DTO 类型
