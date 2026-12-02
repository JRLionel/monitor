import { prisma } from '../db.js';

let hasWarnedDbError = false;

/** 读取全局配置项；数据库不可用时按“未配置”处理 */
export async function getSetting(key: string): Promise<string | null> {
  try {
    const row = await prisma.setting.findUnique({ where: { key } });
    return row?.value ?? null;
  } catch (error) {
    if (!hasWarnedDbError) {
      hasWarnedDbError = true;
      console.warn('读取配置失败，将使用环境变量或默认值：', error);
    }
    return null;
  }
}

export async function putSetting(key: string, value: string): Promise<void> {
  await prisma.setting.upsert({
    where: { key },
    update: { value },
    create: { key, value },
  });
}

export function maskKey(key: string): string {
  if (key.length <= 8) return '****';
  return `${key.slice(0, 4)}****${key.slice(-4)}`;
}
