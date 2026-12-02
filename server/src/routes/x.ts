import { Router } from 'express';
import {
  getXConfig,
  saveXConfig,
  testXConnection,
  XConfigError,
} from '../services/x/config.js';

const router = Router();

// GET /api/x/config —— 读取 X 账号订阅配置（Key 掩码返回）
router.get('/config', async (_req, res) => {
  try {
    res.json({ data: await getXConfig() });
  } catch (error) {
    console.error('[x] 读取配置失败:', error);
    res.status(500).json({ error: '读取 X 配置失败' });
  }
});

// PUT /api/x/config —— 保存 API Key 与订阅账号
router.put('/config', async (req, res) => {
  try {
    const body = (req.body ?? {}) as { apiKey?: unknown; accounts?: unknown };
    res.json({ data: await saveXConfig(body) });
  } catch (error) {
    if (error instanceof XConfigError) {
      res.status(400).json({ error: error.message });
      return;
    }
    console.error('[x] 保存配置失败:', error);
    res.status(500).json({ error: '保存 X 配置失败' });
  }
});

// POST /api/x/test —— 用已保存的 Key 测试连接（失败也返回 200，用 ok 区分）
router.post('/test', async (_req, res) => {
  try {
    res.json({ data: await testXConnection() });
  } catch (error) {
    console.error('[x] 连接测试失败:', error);
    res.status(500).json({ error: '连接测试失败' });
  }
});

export default router;
