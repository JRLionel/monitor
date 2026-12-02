# AI 资讯四页 · 接口契约（内部）

> 供前后端并行开发使用。数据模型已在 `server/prisma/schema.prisma` 落地（`Source / SourceItem / SourceEvent / DailyReport`），共享类型在 `server/src/services/news/types.ts`。
> 约定：所有接口前缀 `/api`；成功返回 JSON；失败 `{ error: string }` + 4xx/5xx；分页统一 `{ data, pagination: { page, limit, total, totalPages } }`。

## 1. 资讯（精选 / 全部动态）

### GET `/api/news/selected`

精选流。`isSelected=true`，`status='scored'`，按 `publishedAt` 倒序（空则 `createdAt`）。

| 参数 | 默认 | 说明 |
|---|---|---|
| page | 1 | 页码 |
| limit | 20 | 每页条数（≤50） |
| days | 30 | 窗口天数（按 publishedAt/createdAt） |
| category | — | 底层类别精确过滤（一般用 filter） |
| filter | all | 分类筛选位：`all` / `firstParty`（仅 T1 一手）/ `model` / `product` / `industry` / `paper` / `tutorial` / `opinion`；一次只能选一个，非法值按 all |

```json
{ "data": [NewsItemDTO], "pagination": { "page": 1, "limit": 20, "total": 12, "totalPages": 1 } }
```

### GET `/api/news/all`

全部动态。`status='scored'`（不含 rejected/pending），按时间倒序；`sort=score` 时按分数倒序。

| 参数 | 默认 | 说明 |
|---|---|---|
| page / limit / days | 1 / 20 / 7 | 同上 |
| q | — | 标题/摘要搜索（含 titleZh/summaryZh） |
| source | — | 信源 slug |
| sort | latest | `latest` \| `score` |
| filter | all | 同 `/selected` 的分类筛选位 |

### GET `/api/news/items/:id`

单条详情：`{ data: NewsItemDTO & { content, source: { slug, name, tier, kind } } }`；未找到 404。

### GET `/api/news/stats`

`{ data: { total, todaySelected, sourceCount, pending, lastFetchAt } }`（`pending` = 仍在等待 AI 判定的条目数，前端据此显示「判定中」并自动轮询）
- `total`：已判定条目总数；`todaySelected`：北京日期今日新增精选；`sourceCount`：启用信源数；`lastFetchAt`：最近成功抓取时间。

### POST `/api/news/refresh`

手动触发一次抓取（不阻塞，异步执行）。`{ ok: true }`。抓取完成后通过轮询刷新页面。

### GET `/api/news/hot`

热点榜（事件维度）。

| 参数 | 默认 | 说明 |
|---|---|---|
| limit | 10 | 事件数（≤30） |
| days | 7 | 事件窗口（lastSeenAt） |

```json
{ "data": [HotEventDTO], "updatedAt": "ISO", "fallback": [NewsItemDTO] }
```

- `data` 为空时，`fallback` 返回近 7 天单条热门（score 倒序，最多 10 条），供页面兜底展示，避免空白。
- 事件成立条件：同一事件 ≥2 条、来自 ≥2 个不同信源；同题判定 = 高相似度自动合并 + 粗召回候选经模型复核。复核决定写入 `EventPairDecision` 缓存（默认 7 天有效）。

### GET `/api/news/events/:id`

事件详情：`{ data: HotEventDTO }`；未找到 404。

## 2. AI 日报

### GET `/api/reports/latest`

最新一期成功日报：`{ data: DailyReportDTO | null }`。

### GET `/api/reports`

分页列表，倒序：`{ data: DailyReportSummary[], pagination }`
`DailyReportSummary = { id, date, title, status, itemCount, generatedBy, createdAt }`

### GET `/api/reports/:id`

详情：`{ data: DailyReportDTO }`，其中 `sections` 为 `DailyReportSections`（已解析），未找到 404。

### POST `/api/reports/generate`

异步生成（body 可选 `{ date?: 'YYYY-MM-DD', limit?: number }`）。返回 `{ ok: true, id }`。若当天已有 success 日报则直接返回其 id。
生成完成推送 socket 事件 `report:done { id, status }`（可选消费，前端可轮询）。

### POST `/api/reports/:id/resend`

重发邮件：`{ ok: boolean, reason?: string }`。

## 3. DailyReportDTO

```json
{
  "id": "uuid",
  "date": "2026-12-02",
  "status": "success",
  "title": "AI 日报 · 12月2日",
  "overview": "2-3 句总述",
  "sections": {
    "lead": { "title": "...", "what": "...", "why": "...", "url": "...", "publishedAt": "...", "importance": "high", "sourceName": "...", "verification": null },
    "items": [ ... ],
    "watchlist": ["..."],
    "stats": { "selected": 8, "sources": 5 }
  },
  "itemCount": 8,
  "model": "deepseek-chat",
  "generatedBy": "ai",
  "error": null,
  "createdAt": "ISO",
  "finishedAt": "ISO"
}
```

## 4. 前端视图与数据映射

| 页面 | 数据源 | 展现要点（对齐 AIHOT） |
|---|---|---|
| 精选 | `/api/news/selected` + `/api/news/stats` + `/api/news/hot?limit=5` | 顶部统计条；热点横条（前 5 事件）；按天折叠的时间线卡片（日期竖轨 + 分数/来源徽标 + 中文标题 + 摘要 + 推荐理由折叠 + 原文链接） |
| 全部 AI 动态 | `/api/news/all` + 搜索框 + 信源过滤 | 列表 + 分页；来源/分数/时间徽标；点击展开摘要；支持 `q` 搜索 |
| 热点榜 | `/api/news/hot?limit=10` | NO.1 大卡（摘要 + 来源数 + 热度条）→ NO.2-3 次卡 → NO.4-10 表格行；标注"独立来源数"与热度计算说明 |
| AI 日报 | `/api/reports/latest` + `/api/reports` + `/api/reports/:id` | 报告版式：报头（期号/日期）+ 概览 + 头条 + 条目列表（what/why/原文/来源+时间）+ 关注线索 + 往期归档选择；"立即生成"按钮 |

## 5. Socket 事件（可选）

- `report:done { id, status }`：日报生成完成。

## 6. 信源与数据来源

首批信源为 35 个公开 AI 资讯 RSS（示范 18 + 扩充 17；全部可直连、无需 API Key；其中 5 个原示范源因网络不可达已替换），分别由 `server/src/services/news/seed.ts` 与 `sourcePack.ts` 在启动时导入；可在后台（后续）或直接改表启停。AI 判定复用 monitor 现有 LLM Provider（`server/src/services/llm/`），未配置 Key 时降级为启发式判定（不入选、不报错）。

## 7. 信源管理（2026-12-02 追加）

### GET `/api/news/sources`

`{ "data": SourceDTO[] }`

```ts
interface SourceDTO {
  id: string;
  slug: string;
  name: string;
  kind: string;            // rss | web_list | ...
  tier: string;            // T1 | T1_5 | T2 | EXCLUDE_MP
  enabled: boolean;
  intervalMinutes: number;
  lastFetchAt: string | null;
  lastOkAt: string | null;
  nextFetchAt: string | null;
  failCount: number;
  lastError: string | null;
  itemCount: number;       // 该源已入库条目数
  selectedCount: number;   // 其中已入选精选的条目数
}
```

### PATCH `/api/news/sources/:id`

body `{ enabled?: boolean; intervalMinutes?: number }`（interval 限 5–1440）。返回 `{ data: SourceDTO }`；未找到 404。

### POST `/api/news/sources/:id/check`

手动抓取单个信源（异步、忽略到期时间）。立即返回 `{ ok: true }`。

### POST `/api/news/sources`

新增 RSS 信源。body `{ slug?, name, feedUrl, tier? }`：
- `slug` 缺省由 URL 主机名 + 随机后缀生成；必须唯一（冲突 409）
- `feedUrl` 必须是 http(s) 合法 URL；`name` 非空
- 返回 `{ data: SourceDTO }`

### DELETE `/api/news/sources/:id`

删除信源（其条目级联删除）。返回 `{ ok: true }`；未找到 404。

### 日报核验字段（第 4 节 sections.items[].verification）

取值 `verified | partial | unverified | null`：
- `verified`：原文抓取成功，标题相似度 ≥0.6、发布日期在窗口内或缺失、关键数字命中
- `partial`：抓到原文但日期缺失/不一致或关键数字未完全命中
- `unverified`：抓取失败或超时（保留条目，仅标注）

## 8. X 账号订阅配置（2026-12-02 追加）

页面位置：「系统设置 → 信源配置 → X 账号」。请求地址由后端固定（`https://api.twitterapi.io/twitter/user/last_tweets`），前端只读展示，无需填写。

### GET `/api/x/config`

```json
{ "data": {
  "provider": "twitterapi",
  "hasKey": true,
  "apiKeyMasked": "tw_ab****cd12",
  "accounts": ["OpenAI", "AnthropicAI"],
  "requestUrl": "https://api.twitterapi.io/twitter/user/last_tweets",
  "accountsLimit": 100,
  "updatedAt": "2026-12-02T03:00:00.000Z"
} }
```

### PUT `/api/x/config`

body `{ "apiKey"?: string, "accounts": string[] }`
- `apiKey` 省略 = 保留原值；传非空字符串 = 更新；传 `""` = 清除
- `accounts`：每个账号自动去 `@`、去空白、大小写不敏感去重；合法格式 `^[A-Za-z0-9_]{1,15}$`；最多 100 个；空数组允许
- 返回与 GET 相同结构；参数非法 400 `{ "error": "..." }`

### POST `/api/x/test`

用已保存的 Key 请求第一个订阅账号的公开信息（10s 超时）。**鉴权失败/网络失败也返回 200**，用 `ok` 区分：

```json
{ "data": { "ok": false, "message": "Key 无效或无权限（HTTP 401）", "checkedAccount": "OpenAI" } }
{ "data": { "ok": true, "message": "连接成功（@OpenAI）", "latencyMs": 420, "checkedAccount": "OpenAI" } }
```
未配置 Key 或没有账号时：`ok: false` + 明确提示（不发起网络请求）。
