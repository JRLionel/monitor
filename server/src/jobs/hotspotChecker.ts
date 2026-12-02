import { Server } from 'socket.io';
import { prisma } from '../db.js';
import {
  analyzeContent,
  expandKeyword,
  preMatchKeyword,
  summarizeScanDigest,
  type DigestItem,
} from '../services/ai.js';
import { sendScanDigestEmail } from '../services/email.js';
import { loadTodayCandidatePool, type RadarCandidate } from '../services/hotspot/candidatePool.js';

/** 单个关键词本轮最多送 AI 分析的条数，避免一个词打满配额。 */
const PER_KEYWORD_AI_QUOTA = 20;
/** 单轮巡检全局最多送 AI 分析的条数，避免今日候选过多导致成本失控。 */
const PER_RUN_AI_QUOTA = 80;

const TIER_PRIORITY: Record<string, number> = {
  T1: 0,
  T1_5: 1,
  T2: 2,
  EXCLUDE_MP: 3,
};

/** 排序：信源分级优先，其次发布时间倒序。 */
function compareCandidates(a: RadarCandidate, b: RadarCandidate): number {
  const tierDiff = (TIER_PRIORITY[a.tier ?? ''] ?? 9) - (TIER_PRIORITY[b.tier ?? ''] ?? 9);
  if (tierDiff !== 0) return tierDiff;
  return (b.publishedAt?.getTime() ?? 0) - (a.publishedAt?.getTime() ?? 0);
}

export async function runHotspotCheck(io: Server): Promise<void> {
  console.log('🔍 Starting hotspot check...');

  // 获取所有激活的关键词
  const keywords = await prisma.keyword.findMany({
    where: { isActive: true }
  });

  if (keywords.length === 0) {
    console.log('No active keywords to monitor');
    return;
  }

  // 今日候选池：动态（SourceItem）+ 公众号（WechatArticle），只读一次供所有关键词共用
  const pool = await loadTodayCandidatePool();
  console.log(
    `今日候选：动态 ${pool.stats.news} 条，公众号 ${pool.stats.wechat} 条，URL 去重后 ${pool.items.length} 条`
  );

  if (pool.items.length === 0) {
    console.log('今日暂无更新条目，巡检结束');
    return;
  }

  console.log(`Checking ${keywords.length} keywords...`);

  let newHotspotsCount = 0;
  let aiCalls = 0;
  let globalQuotaReached = false;
  // 本轮新增热点，扫描结束后统一汇总成一封邮件
  const digestItems: DigestItem[] = [];

  for (const keyword of keywords) {
    if (globalQuotaReached) break;
    console.log(`\n📎 Checking keyword: "${keyword.text}"`);

    try {
      // 第一步：Query Expansion（查询扩展）
      console.log(`  🔍 Expanding keyword "${keyword.text}"...`);
      const expandedKeywords = await expandKeyword(keyword.text);
      console.log(`  📋 Expanded to ${expandedKeywords.length} variants: ${expandedKeywords.slice(0, 5).join(', ')}${expandedKeywords.length > 5 ? '...' : ''}`);

      // 第二步：在今日候选池内做轻量预匹配，未命中不调用 AI
      const matched: Array<{ candidate: RadarCandidate; preMatch: { matched: boolean; matchedTerms: string[] } }> = [];
      for (const candidate of pool.items) {
        const preMatch = preMatchKeyword(`${candidate.title}\n${candidate.content}`, expandedKeywords);
        if (preMatch.matched) matched.push({ candidate, preMatch });
      }

      console.log(`  🎯 预匹配命中 ${matched.length} 条`);
      if (matched.length === 0) {
        continue;
      }

      let processed = 0;
      const ordered = [...matched].sort((a, b) => compareCandidates(a.candidate, b.candidate));
      for (const { candidate, preMatch } of ordered) {
        if (processed >= PER_KEYWORD_AI_QUOTA) {
          console.log(`  ⏸ 关键词配额用尽（${PER_KEYWORD_AI_QUOTA} 条），跳过剩余 ${matched.length - processed} 条`);
          break;
        }
        if (aiCalls >= PER_RUN_AI_QUOTA) {
          console.log(`  ⏸ 本轮 AI 配额用尽（${PER_RUN_AI_QUOTA} 条），停止后续关键词`);
          globalQuotaReached = true;
          break;
        }

        try {
          // 检查是否已存在
          const existing = await prisma.hotspot.findFirst({
            where: {
              url: candidate.url,
              source: candidate.sourceKey
            }
          });

          if (existing) {
            continue;
          }

          // 进入 AI 分析即消耗配额
          processed++;
          aiCalls++;

          const fullText = `${candidate.title}\n${candidate.content}`;
          const analysis = await analyzeContent(fullText, keyword.text, preMatch);

          // 只保存真实且相关的热点
          if (!analysis.isReal) {
            console.log(`  ❌ Filtered fake/spam: ${candidate.title.slice(0, 30)}...`);
            continue;
          }

          // 相关性阈值：50 分以下过滤
          if (analysis.relevance < 50) {
            console.log(`  ⏭ Low relevance (${analysis.relevance}): ${candidate.title.slice(0, 30)}...`);
            continue;
          }

          // 额外规则：关键词未被提及且相关性不足 65 → 过滤
          if (!analysis.keywordMentioned && analysis.relevance < 65) {
            console.log(`  ⏭ Keyword not mentioned & relevance < 65 (${analysis.relevance}): ${candidate.title.slice(0, 30)}...`);
            continue;
          }

          // 保存热点
          const hotspot = await prisma.hotspot.create({
            data: {
              title: candidate.title,
              content: candidate.snippet,
              url: candidate.url,
              source: candidate.sourceKey,
              sourceId: candidate.sourceId,
              isReal: analysis.isReal,
              relevance: analysis.relevance,
              relevanceReason: analysis.relevanceReason || null,
              keywordMentioned: analysis.keywordMentioned ?? null,
              importance: analysis.importance,
              summary: analysis.summary,
              authorName: candidate.author || null,
              publishedAt: candidate.publishedAt || null,
              keywordId: keyword.id
            },
            include: {
              keyword: true
            }
          });

          newHotspotsCount++;
          console.log(`  ✅ New hotspot [${candidate.sourceName}]: ${hotspot.title.slice(0, 40)}... (${analysis.importance})`);

          // 实时推送到已订阅该关键词的客户端（仅刷新列表，不逐条弹通知）
          io.to(`keyword:${keyword.text}`).emit('hotspot:new', hotspot);

          // 收集到本轮简报，扫描结束后统一发送
          digestItems.push({
            index: digestItems.length,
            keyword: keyword.text,
            source: candidate.sourceName,
            importance: hotspot.importance,
            relevance: hotspot.relevance,
            title: hotspot.title,
            summary: hotspot.summary,
            url: hotspot.url,
            publishedAt: hotspot.publishedAt
          });

        } catch (error) {
          console.error(`  Error processing result:`, error);
        }
      }

      // 避免过快请求
      await new Promise(resolve => setTimeout(resolve, 500));

    } catch (error) {
      console.error(`Error checking keyword "${keyword.text}":`, error);
    }
  }

  // 本轮扫描结束时统一生成 AI 简报并发送一封邮件
  if (digestItems.length > 0) {
    const scanTime = new Date();
    const keywordTexts = keywords.map(k => k.text);
    try {
      const digest = await summarizeScanDigest(digestItems, { keywords: keywordTexts, scanTime });
      const sent = await sendScanDigestEmail(digest, digestItems, { keywords: keywordTexts, scanTime });
      console.log(
        sent
          ? `📧 本轮简报已发送：${digestItems.length} 条热点，${digest.topics.length} 个主题（${digest.generatedBy === 'ai' ? 'AI 总结' : '模板兜底'}）`
          : '📧 本轮简报未发送：未配置发件账户/收件邮箱或发送失败'
      );
    } catch (error) {
      console.error('Failed to send scan digest email:', error);
    }
  }

  // 一轮扫描结束：只发一条通知（不再逐条通知）
  if (newHotspotsCount > 0) {
    const topTitles = digestItems.slice(0, 3).map(item => item.title);
    const content = `本轮新增 ${newHotspotsCount} 条热点${topTitles.length ? `：${topTitles.join('；')}${newHotspotsCount > topTitles.length ? ' 等' : ''}` : ''}`;

    try {
      await prisma.notification.create({
        data: {
          type: 'hotspot',
          title: `热点巡检完成：新增 ${newHotspotsCount} 条热点`,
          content: content.slice(0, 500),
        },
      });

      io.emit('notification', {
        type: 'hotspot',
        title: '热点巡检完成',
        content,
        count: newHotspotsCount,
      });
    } catch (error) {
      console.error('Failed to create scan notification:', error);
    }

    io.emit('scan:complete', { count: newHotspotsCount });
  }

  console.log(`\n✨ Hotspot check completed. Found ${newHotspotsCount} new hotspots.`);
}
