import { Router } from 'express';
import {
  getMcpStatus,
  saveMcpConfig,
  searchWithMcp,
  testMcpConnection,
} from '../services/mcp/registry.js';

const router = Router();

// MCP 配置状态（密钥已脱敏）
router.get('/status', async (req, res) => {
  try {
    res.json(await getMcpStatus());
  } catch (error) {
    console.error('Error fetching MCP status:', error);
    res.status(500).json({ error: 'Failed to fetch MCP status' });
  }
});

// 保存 MCP 地址 / API Key；apiKey 为空时不覆盖已有密钥
router.put('/config', async (req, res) => {
  try {
    const { url, apiKey } = req.body ?? {};

    if (url !== undefined && typeof url !== 'string') {
      return res.status(400).json({ error: 'url must be a string' });
    }
    if (apiKey !== undefined && typeof apiKey !== 'string') {
      return res.status(400).json({ error: 'apiKey must be a string' });
    }

    await saveMcpConfig({ url, apiKey });
    res.json(await getMcpStatus());
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Failed to save MCP config';
    res.status(400).json({ error: message });
  }
});

// 连接测试：initialize + tools/list
router.post('/test', async (req, res) => {
  try {
    res.json(await testMcpConnection());
  } catch (error) {
    console.error('Error testing MCP connection:', error);
    res.status(500).json({ ok: false, error: 'MCP 连接测试失败' });
  }
});

// 调用 search_pro 做一次联网搜索（只读，不写入热点库）
router.post('/search', async (req, res) => {
  try {
    const { query } = req.body ?? {};

    if (typeof query !== 'string' || !query.trim()) {
      return res.status(400).json({ ok: false, error: 'query is required' });
    }
    if (query.trim().length > 500) {
      return res.status(400).json({ ok: false, error: 'query 不能超过 500 个字符' });
    }

    res.json(await searchWithMcp(query.trim()));
  } catch (error) {
    console.error('Error calling MCP search:', error);
    res.status(500).json({ ok: false, error: 'MCP 搜索失败' });
  }
});

export default router;
