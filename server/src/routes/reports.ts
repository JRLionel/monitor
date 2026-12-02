// AI 日报 API：最新一期 / 分页列表 / 详情 / 异步生成 / 邮件重发。
// 契约见 docs/AI资讯页面_接口契约.md 第 2 节。
//
// 注意：/latest 必须注册在 /:id 之前，否则会被当成 id 匹配掉。

import { Router } from 'express';
import nodemailer from 'nodemailer';
import type { Server } from 'socket.io';
import { prisma } from '../db.js';
import {
  generateDailyReport,
  getReport,
  latestReport,
  listReports,
  type DailyReportDTO,
} from '../services/insight/daily.js';
import { beijingDateString, beijingDayWindow, reportTitle } from '../services/insight/heuristics.js';
import { createScheduleStore } from '../services/scheduleStore.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
/** 同一天正在生成时避免重复触发（进程内守卫，单实例部署足够）。 */
const generatingDates = new Set<string>();

/** 日报邮件定时发送设置（默认每天 09:00，与出刊时间一致）。 */
export const reportEmailScheduleStore = createScheduleStore({
  keyPrefix: 'report_email',
  defaultMode: 'daily',
  defaultDailyTime: '09:00',
  messages: {
    mode: '发送模式不正确',
    interval: '发送间隔仅支持 30 分钟 / 1 小时 / 2 小时 / 4 小时 / 8 小时',
    time: '发送时刻格式应为 HH:MM，分钟仅支持 00 / 15 / 30 / 45',
  },
});

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function itemBlockHtml(label: string, title: string, what: string, why: string, url: string): string {
  return `
    <div style="margin: 0 0 16px; padding: 14px 16px; background: #ffffff; border: 1px solid #e2e8f0; border-left: 3px solid #6366f1; border-radius: 6px;">
      <p style="margin: 0 0 6px; font-size: 12px; letter-spacing: 1px; color: #94a3b8;">${escapeHtml(label)}</p>
      <h3 style="margin: 0 0 8px; font-size: 16px; line-height: 1.5; color: #0f172a;">${escapeHtml(title)}</h3>
      <p style="margin: 0 0 8px; font-size: 14px; line-height: 1.7; color: #334155;">${escapeHtml(what)}</p>
      ${why ? `<p style="margin: 0 0 8px; font-size: 13px; line-height: 1.6; color: #6366f1;">推荐理由：${escapeHtml(why)}</p>` : ''}
      <a href="${escapeHtml(url)}" style="font-size: 13px; color: #6366f1; text-decoration: none;">阅读原文 →</a>
    </div>
  `;
}

/** 把日报 DTO 渲染成一封可发送的 HTML 邮件。 */
function buildReportEmailHtml(report: DailyReportDTO): string {
  const sections = report.sections;
  const lead = sections?.lead ?? null;
  const items = sections?.items ?? [];
  const watchlist = sections?.watchlist ?? [];
  const stats = sections?.stats;

  return `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"></head>
<body style="margin: 0; background: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
  <div style="max-width: 640px; margin: 0 auto; padding: 20px;">
    <div style="background: linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%); color: #ffffff; padding: 24px; border-radius: 8px 8px 0 0;">
      <p style="margin: 0 0 6px; font-size: 12px; letter-spacing: 2px; opacity: 0.85;">HOTPULSE · AI 日报</p>
      <h1 style="margin: 0; font-size: 21px; line-height: 1.4;">${escapeHtml(report.title ?? `AI 日报 · ${report.date}`)}</h1>
      <p style="margin: 10px 0 0; font-size: 13px; opacity: 0.9;">
        第 ${escapeHtml(report.date)} 期${stats ? ` · 精选 ${stats.selected} 条 · ${stats.sources} 个信源` : ''}
      </p>
    </div>
    <div style="background: #f8fafc; padding: 20px; border-radius: 0 0 8px 8px;">
      ${report.overview ? `<p style="margin: 0 0 18px; font-size: 14px; line-height: 1.8; color: #334155;">${escapeHtml(report.overview)}</p>` : ''}
      ${lead ? itemBlockHtml('头条', lead.title, lead.what, lead.why, lead.url) : ''}
      ${items.map(item => itemBlockHtml('精选', item.title, item.what, item.why, item.url)).join('')}
      ${watchlist.length > 0 ? `
        <div style="padding: 12px 16px; background: #eef2ff; border-left: 3px solid #6366f1; border-radius: 4px; font-size: 13px; color: #3730a3;">
          <strong>关注线索：</strong>${watchlist.map(escapeHtml).join('；')}
        </div>
      ` : ''}
      <p style="margin: 24px 0 0; font-size: 12px; color: #94a3b8; line-height: 1.6;">
        本邮件由 HotPulse 热点雷达自动生成${report.model ? `（模型 ${escapeHtml(report.model)}）` : ''}。
      </p>
    </div>
  </div>
</body>
</html>`;
}

export interface SendReportEmailResult {
  ok: boolean;
  reason?: string;
}

/**
 * 把指定日报发送给所有启用的收件人。
 * 未配置发件账户/收件人或该期未成功生成时返回 ok:false，不抛异常。
 */
export async function sendReportEmailById(id: string): Promise<SendReportEmailResult> {
  const report = await getReport(id);
  if (!report) {
    return { ok: false, reason: '日报不存在' };
  }
  if (report.status !== 'success' || !report.sections) {
    return { ok: false, reason: '该期日报尚未成功生成，无法发送' };
  }

  const account = await prisma.emailAccount.findFirst({ where: { isActive: true } });
  const recipients = await prisma.emailRecipient.findMany({
    where: { isEnabled: true },
    orderBy: { createdAt: 'asc' },
  });

  if (!account || recipients.length === 0) {
    return { ok: false, reason: '未配置发件账户或收件人' };
  }

  try {
    const transporter = nodemailer.createTransport({
      host: account.host,
      port: account.port,
      secure: account.secure,
      auth: { user: account.username, pass: account.password },
    });

    await transporter.sendMail({
      from: account.username,
      to: recipients.map(recipient => recipient.address).join(', '),
      subject: `📰 ${report.title ?? `AI 日报 · ${report.date}`}`,
      html: buildReportEmailHtml(report),
    });

    await prisma.dailyReport.update({
      where: { id: report.id },
      data: { sentAt: new Date() },
    });

    return { ok: true };
  } catch (error) {
    console.error('Error sending daily report email:', error);
    return { ok: false, reason: '邮件发送失败' };
  }
}

export function createReportsRouter(io: Server): Router {
  const router = Router();

  // 邮件定时发送设置
  router.get('/email-schedule', async (_req, res) => {
    try {
      res.json(await reportEmailScheduleStore.getSchedule());
    } catch (error) {
      console.error('Error fetching report email schedule:', error);
      res.status(500).json({ error: '获取日报邮件定时设置失败' });
    }
  });

  router.put('/email-schedule', async (req, res) => {
    try {
      const saved = await reportEmailScheduleStore.saveSchedule(req.body ?? {});
      res.json(saved);
    } catch (error) {
      res.status(400).json({
        error: error instanceof Error ? error.message : '保存日报邮件定时设置失败',
      });
    }
  });

  // 最新一期成功日报
  router.get('/latest', async (_req, res) => {
    try {
      res.json({ data: await latestReport() });
    } catch (error) {
      console.error('Error fetching latest report:', error);
      res.status(500).json({ error: '获取最新日报失败' });
    }
  });

  // 分页列表（倒序）
  router.get('/', async (req, res) => {
    try {
      const page = Number.parseInt(String(req.query.page ?? '1'), 10);
      const limit = Number.parseInt(String(req.query.limit ?? '20'), 10);
      const result = await listReports(
        Number.isFinite(page) ? page : 1,
        Number.isFinite(limit) ? limit : 20
      );
      res.json(result);
    } catch (error) {
      console.error('Error listing reports:', error);
      res.status(500).json({ error: '获取日报列表失败' });
    }
  });

  // 异步生成（body 可选 { date?: 'YYYY-MM-DD', force?: boolean }）
  // force=true 时即使当天已有 success 日报也会按当前精选重建整份。
  router.post('/generate', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { date?: unknown; force?: unknown };
      const date =
        typeof body.date === 'string' && body.date.trim() ? body.date.trim() : beijingDateString();
      const force = body.force === true;

      if (!DATE_RE.test(date)) {
        return res.status(400).json({ error: 'date 格式应为 YYYY-MM-DD' });
      }
      try {
        beijingDayWindow(date);
      } catch {
        return res.status(400).json({ error: 'date 不是有效日期' });
      }

      const existing = await prisma.dailyReport.findUnique({ where: { date } });
      if (!force && existing?.status === 'success') {
        return res.json({ ok: true, id: existing.id });
      }

      if (generatingDates.has(date)) {
        if (existing) return res.json({ ok: true, id: existing.id });
        return res.status(202).json({ ok: true, id: null });
      }

      // 先落一条 running 记录，立即把 id 返回给前端；生成在后台完成
      const row = await prisma.dailyReport.upsert({
        where: { date },
        create: { date, status: 'running', trigger: 'manual', title: reportTitle(date) },
        update: { status: 'running', trigger: 'manual', title: reportTitle(date), error: null, finishedAt: null },
      });

      generatingDates.add(date);
      res.json({ ok: true, id: row.id });

      void generateDailyReport({ date, trigger: 'manual' })
        .then(result => {
          io.emit('report:done', { id: result.id || row.id, status: result.status });
        })
        .catch(error => {
          console.error('Async daily report generation failed:', error);
          io.emit('report:done', { id: row.id, status: 'failed' });
        })
        .finally(() => {
          generatingDates.delete(date);
        });
    } catch (error) {
      console.error('Error triggering daily report:', error);
      res.status(500).json({ error: '触发生成日报失败' });
    }
  });

  // 手动发送邮件：发送 id 对应的日报（前端传当前展示的这一期）
  router.post('/:id/resend', async (req, res) => {
    try {
      const report = await getReport(req.params.id);
      if (!report) {
        return res.status(404).json({ error: '日报不存在' });
      }
      res.json(await sendReportEmailById(report.id));
    } catch (error) {
      console.error('Error resending daily report email:', error);
      res.json({ ok: false, reason: '邮件发送失败' });
    }
  });

  // 详情（放最后，避免吞掉 /latest 与 /generate 之外的路径）
  router.get('/:id', async (req, res) => {
    try {
      const report = await getReport(req.params.id);
      if (!report) {
        return res.status(404).json({ error: '日报不存在' });
      }
      res.json({ data: report });
    } catch (error) {
      console.error('Error fetching report:', error);
      res.status(500).json({ error: '获取日报详情失败' });
    }
  });

  return router;
}

export default createReportsRouter;
