import express from 'express';
import cors from 'cors';
import { createServer } from 'http';
import { Server } from 'socket.io';
import dotenv from 'dotenv';
import cron from 'node-cron';

import { prisma } from './db.js';
import keywordsRouter from './routes/keywords.js';
import hotspotsRouter from './routes/hotspots.js';
import settingsRouter from './routes/settings.js';
import aiRouter from './routes/ai.js';
import mcpRouter from './routes/mcp.js';
import notificationsRouter from './routes/notifications.js';
import emailRouter from './routes/email.js';
import sourcesRouter from './routes/sources.js';
import hotBoardRouter from './routes/hotBoard.js';
import createWechatRouter from './routes/wechat.js';
import newsRouter from './routes/news.js';
import xRouter from './routes/x.js';
import { createReportsRouter, reportEmailScheduleStore, sendReportEmailById } from './routes/reports.js';
import { seedBuiltinWechatSources } from './services/wechat/builtin.js';
import { seedNewsSources } from './services/news/seed.js';
import { seedExtraSources } from './services/news/sourcePack.js';
import { ingestDueSources } from './services/news/ingest.js';
import { analyzePendingItems } from './services/insight/score.js';
import { getNewsAnalyzeConfig } from './services/news/analyzeConfig.js';
import { clusterEvents } from './services/insight/hot.js';
import { generateDailyReport } from './services/insight/daily.js';
import { beijingDateString, beijingDayWindow } from './services/insight/heuristics.js';
import { getChatProvider } from './services/llm/registry.js';
import { DAILY_REPORT_TIME } from './services/news/types.js';
import { runHotspotCheck } from './jobs/hotspotChecker.js';
import { runWechatCheck } from './jobs/wechatChecker.js';
import {
  getWechatSchedule,
  isWechatScheduleDue,
  markWechatScheduleRun,
} from './services/wechat/schedule.js';
import {
  getHotspotSchedule,
  isHotspotScheduleDue,
  markHotspotScheduleRun,
} from './services/hotspot/schedule.js';

dotenv.config();

const app = express();
const httpServer = createServer(app);
const io = new Server(httpServer, {
  cors: {
    origin: process.env.CLIENT_URL || 'http://localhost:5173',
    methods: ['GET', 'POST']
  }
});

// Middleware
app.use(cors());
app.use(express.json());

// Routes
app.use('/api/keywords', keywordsRouter);
app.use('/api/hotspots', hotspotsRouter);
app.use('/api/settings', settingsRouter);
app.use('/api/ai', aiRouter);
app.use('/api/mcp', mcpRouter);
app.use('/api/notifications', notificationsRouter);
app.use('/api/email', emailRouter);
app.use('/api/sources', sourcesRouter);
app.use('/api/hot-board', hotBoardRouter);
app.use('/api/wechat', createWechatRouter(io));
app.use('/api/news', newsRouter);
app.use('/api/x', xRouter);
app.use('/api/reports', createReportsRouter(io));

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Manual trigger for hotspot check
app.post('/api/check-hotspots', async (req, res) => {
  try {
    await runHotspotCheck(io);
    res.json({ message: 'Hotspot check completed' });
  } catch (error) {
    res.status(500).json({ error: 'Failed to run hotspot check' });
  }
});

// WebSocket connection handling
io.on('connection', (socket) => {
  console.log('Client connected:', socket.id);

  socket.on('subscribe', (keywords: string[]) => {
    keywords.forEach(kw => socket.join(`keyword:${kw}`));
    console.log(`Socket ${socket.id} subscribed to:`, keywords);
  });

  socket.on('unsubscribe', (keywords: string[]) => {
    keywords.forEach(kw => socket.leave(`keyword:${kw}`));
  });

  socket.on('disconnect', () => {
    console.log('Client disconnected:', socket.id);
  });
});

// Scheduled job: 每分钟按「热点雷达 - 巡检设置」判断是否执行巡检
let hotspotTickRunning = false;
cron.schedule('* * * * *', async () => {
  if (hotspotTickRunning) return;
  hotspotTickRunning = true;
  try {
    const schedule = await getHotspotSchedule();
    const lastRunAt = schedule.lastRunAt ? new Date(schedule.lastRunAt) : null;
    const now = new Date();
    if (!isHotspotScheduleDue(schedule, lastRunAt, now)) return;

    console.log('🔄 Running scheduled hotspot check...');
    await runHotspotCheck(io);
    await markHotspotScheduleRun(now);
    console.log('✅ Scheduled hotspot check completed');
  } catch (error) {
    console.error('❌ Scheduled hotspot check failed:', error);
  } finally {
    hotspotTickRunning = false;
  }
});

// Scheduled job: 每分钟按「公众号订阅 - 刷新设置」判断是否执行刷新
let wechatTickRunning = false;
cron.schedule('* * * * *', async () => {
  if (wechatTickRunning) return;
  wechatTickRunning = true;
  try {
    const schedule = await getWechatSchedule();
    const lastRunAt = schedule.lastRunAt ? new Date(schedule.lastRunAt) : null;
    const now = new Date();
    if (!isWechatScheduleDue(schedule, lastRunAt, now)) return;

    console.log('📰 Running scheduled WeChat subscription check...');
    await runWechatCheck(io);
    await markWechatScheduleRun(now);
  } catch (error) {
    console.error('❌ Scheduled WeChat check failed:', error);
  } finally {
    wechatTickRunning = false;
  }
});

// ---------------------------------------------------------------------------
// AI 资讯流水线（借鉴 AIHOT 的「源订阅」通道）
// 采集到期信源 → AI 判定 → 事件聚类（热点榜）→ 每日出刊（AI 日报）
// ---------------------------------------------------------------------------
const BEIJING_OFFSET_MS = 8 * 3600 * 1000;
function beijingNow(now = new Date()): { date: string; hhmm: string } {
  const d = new Date(now.getTime() + BEIJING_OFFSET_MS);
  return { date: d.toISOString().slice(0, 10), hhmm: d.toISOString().slice(11, 16) };
}

// 三条互相独立的后台流水线：抓取 / 判定 / 出刊。
// 分开是为了互不阻塞——抓取遇到超时源可能耗时几分钟，不能把判定一起卡住。
// 判定在「有积压」时每分钟推进一批，首批内容通常 1 分钟内出现；每日有调用上限护栏。
// 配额（每批条数 / 每日上限）每分钟从数据库读取一次，界面保存后无需重启即可生效。

async function analyzedTodayCount(date: string): Promise<number> {
  const [year, month, day] = date.split('-').map(Number);
  const start = new Date(Date.UTC(year, month - 1, day) - BEIJING_OFFSET_MS);
  return prisma.sourceItem.count({
    where: { analyzedAt: { gte: start, lt: new Date(start.getTime() + 86_400_000) } },
  });
}

// ① 抓取：每 5 分钟把到期的信源抓一遍（单源失败独立退避，不阻塞别的源）
let ingestTickRunning = false;
cron.schedule('* * * * *', async () => {
  if (ingestTickRunning) return;
  if (new Date().getMinutes() % 5 !== 0) return;
  ingestTickRunning = true;
  try {
    const r = await ingestDueSources();
    if (r.created > 0) console.log(`📡 AI 资讯抓取：${r.sources} 个信源，新增 ${r.created} 条`);
  } catch (error) {
    console.error('❌ AI 资讯抓取失败:', error);
  } finally {
    ingestTickRunning = false;
  }
});

// ② AI 判定：有积压就每分钟推进（并发 2，单批上限可配），带每日调用上限
let analyzeTickRunning = false;
let warnedNoProvider = false;
let warnedDailyLimit = '';
cron.schedule('* * * * *', async () => {
  if (analyzeTickRunning) return;
  analyzeTickRunning = true;
  try {
    const backlog = await prisma.sourceItem.count({ where: { status: 'pending' } });
    if (backlog === 0) return;

    const active = await getChatProvider();
    if (!active) {
      if (!warnedNoProvider) {
        console.warn('[资讯] 未配置 AI Provider：条目保持待判定（配好模型 Key 后自动开始判定）');
        warnedNoProvider = true;
      }
      return;
    }
    warnedNoProvider = false;

    const { perRun, dailyLimit } = await getNewsAnalyzeConfig();
    const { date } = beijingNow();
    const doneToday = await analyzedTodayCount(date);
    if (doneToday >= dailyLimit) {
      if (warnedDailyLimit !== date) {
        console.warn(`[资讯] 今日 AI 判定已达上限 ${dailyLimit} 条，暂停到明天（积压 ${backlog}）`);
        warnedDailyLimit = date;
      }
      return;
    }

    const budget = Math.min(perRun, dailyLimit - doneToday);
    const a = await analyzePendingItems(budget);
    if (a.analyzed > 0) {
      console.log(
        `🤖 AI 判定：${a.analyzed} 条（入选 ${a.selected}），剩余待判定约 ${Math.max(0, backlog - a.analyzed)} 条`
      );
    }

    // 聚类是 O(n²) 重活：判定推进后每 5 分钟算一次即可
    if (a.analyzed > 0 && new Date().getMinutes() % 5 === 2) {
      const c = await clusterEvents();
      if (c.items > 0) console.log(`🔥 事件聚类：${c.events} 个事件，覆盖 ${c.items} 条资讯`);
    }
  } catch (error) {
    console.error('❌ AI 判定流水线失败:', error);
  } finally {
    analyzeTickRunning = false;
  }
});

// ③ 每日出刊：北京时间到点且当天还没有日报时才生成
let reportTickRunning = false;
cron.schedule('* * * * *', async () => {
  if (reportTickRunning) return;
  reportTickRunning = true;
  try {
    const { date, hhmm } = beijingNow();
    if (hhmm < DAILY_REPORT_TIME) return;

    // 补刊：停机/首次部署会错过前几期。为最近 3 天里「有入选条目、但还没有日报」的日期补生成，
    // 避免首页日报长期为空（已出刊的日期不重写）。
    const now = new Date();
    for (let offset = 1; offset <= 3; offset += 1) {
      const missingDate = beijingDateString(new Date(now.getTime() - offset * 86_400_000));
      const exists = await prisma.dailyReport.findUnique({ where: { date: missingDate } });
      if (exists) continue;
      const { start, end } = beijingDayWindow(missingDate);
      const itemsInDay = await prisma.sourceItem.count({
        where: {
          status: 'scored',
          isSelected: true,
          backfill: false,
          OR: [
            { publishedAt: { gte: start, lt: end } },
            { publishedAt: null, createdAt: { gte: start, lt: end } },
          ],
        },
      });
      if (itemsInDay === 0) continue;
      const filled = await generateDailyReport({ date: missingDate, trigger: 'schedule' });
      console.log(`📰 AI 日报补刊：${missingDate} ${filled.status}，${filled.itemCount} 条`);
      io.emit('report:done', { id: filled.id, status: filled.status });
    }

    const existing = await prisma.dailyReport.findUnique({ where: { date } });
    if (existing) {
      // 正式一期（success/running/failed）不重写；但「空刊」不是一期：
      // 当天后来有了入选条目时补生成一次，避免用户看到的日报永远是空的。
      if (existing.status !== 'skipped') return;
      const { start, end } = beijingDayWindow(date);
      const selectedInWindow = await prisma.sourceItem.count({
        where: {
          status: 'scored',
          isSelected: true,
          backfill: false,
          OR: [
            { publishedAt: { gte: start, lt: end } },
            { publishedAt: null, createdAt: { gte: start, lt: end } },
          ],
        },
      });
      if (selectedInWindow === 0) return;
      console.log(`📰 AI 日报：${date} 从空刊补生成（新增入选 ${selectedInWindow} 条）`);
    }
    const r = await generateDailyReport({ date, trigger: 'schedule' });
    console.log(`📰 AI 日报：${date} ${r.status}，${r.itemCount} 条`);
    io.emit('report:done', { id: r.id, status: r.status });
  } catch (error) {
    console.error('❌ AI 日报出刊失败:', error);
  } finally {
    reportTickRunning = false;
  }
});

// ④ AI 日报邮件定时发送：按「AI 日报 - 定时设置」把当天日报发到已启用收件人
let reportEmailTickRunning = false;
cron.schedule('* * * * *', async () => {
  if (reportEmailTickRunning) return;
  reportEmailTickRunning = true;
  try {
    const schedule = await reportEmailScheduleStore.getSchedule();
    const lastRunAt = schedule.lastRunAt ? new Date(schedule.lastRunAt) : null;
    const now = new Date();
    if (!reportEmailScheduleStore.isDue(schedule, lastRunAt, now)) return;

    const date = beijingDateString();
    const existing = await prisma.dailyReport.findUnique({ where: { date } });

    // 当天日报还没生成/仍在生成时先等待（不标记已执行，下一分钟继续检查）
    if (!existing || existing.status === 'running' || existing.status === 'generating') {
      return;
    }

    const result =
      existing.status === 'success'
        ? await sendReportEmailById(existing.id)
        : { ok: false, reason: `日报状态为 ${existing.status}，无内容可发送` };

    console.log(
      result.ok
        ? `📧 AI 日报邮件已发送：${date}`
        : `📧 AI 日报邮件未发送：${result.reason ?? '未知原因'}`
    );

    await reportEmailScheduleStore.markRun(now);
  } catch (error) {
    console.error('❌ AI 日报邮件定时发送失败:', error);
  } finally {
    reportEmailTickRunning = false;
  }
});

// Export for use in other modules
export { io };

const PORT = process.env.PORT || 3001;

httpServer.listen(PORT, () => {
  console.log(`
  🔥 热点监控服务启动成功!
  📡 Server running on http://localhost:${PORT}
  🔌 WebSocket ready
  ⏰ Hotspot check follows the radar patrol schedule
  `);

  // 内置默认订阅（配置写死、不可删除），启动时自动同步
  void seedBuiltinWechatSources(io);

  // AI 资讯信源（AIHOT 示范 18 个 + 扩充包 17 个公开 RSS），首次启动导入，已存在的不覆盖
  void seedNewsSources()
    .then((count) => {
      if (count > 0) console.log(`📚 AI 资讯信源已就绪：示范 ${count} 个`);
    })
    .catch((error) => console.error('❌ AI 资讯信源导入失败:', error));
  void seedExtraSources()
    .then((count) => {
      if (count > 0) console.log(`📚 AI 资讯信源扩充包已就绪：${count} 个`);
    })
    .catch((error) => console.error('❌ AI 资讯扩充信源导入失败:', error));
});

// Graceful shutdown
process.on('SIGINT', async () => {
  console.log('Shutting down...');
  await prisma.$disconnect();
  process.exit(0);
});
