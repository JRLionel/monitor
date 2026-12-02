import { getSetting, maskKey, putSetting } from '../settings.js';
import { McpClient, type McpServerInfo, type McpToolCallResult } from './client.js';

/**
 * 项目内置的 MCP 服务定义。
 * 目前只接入阿里云百炼 EnhancedSearch（联网搜索，工具 search_pro）。
 */
export const ENHANCED_SEARCH_MCP = {
  id: 'enhanced-search',
  name: '阿里云百炼 EnhancedSearch',
  description: '联网搜索 MCP，提供实时网络搜索工具 search_pro',
  defaultUrl: 'https://dashscope.aliyuncs.com/api/v1/mcps/EnhancedSearch/mcp',
} as const;

const SETTING_PREFIX = 'mcp.enhancedSearch';

export interface McpConfig {
  url: string;
  apiKey: string | null;
}

export interface McpStatus {
  id: string;
  name: string;
  description: string;
  url: string;
  configured: boolean;
  apiKeyMasked: string;
}

export interface McpTestResult {
  ok: boolean;
  latencyMs?: number;
  protocolVersion?: string;
  serverInfo?: McpServerInfo;
  tools?: { name: string; description?: string }[];
  error?: string;
}

/** EnhancedSearch search_pro 返回的单条网页结果 */
export interface McpSearchPage {
  title: string;
  url: string;
  snippet: string;
  hostname?: string;
  hostlogo?: string;
  images?: string[];
}

export interface McpSearchResult {
  ok: boolean;
  query?: string;
  requestId?: string;
  status?: string;
  pages?: McpSearchPage[];
  raw?: unknown;
  latencyMs?: number;
  error?: string;
}

const SEARCH_TIMEOUT_MS = 40_000;

export async function getMcpConfig(): Promise<McpConfig> {
  const [url, apiKey] = await Promise.all([
    getSetting(`${SETTING_PREFIX}.url`),
    getSetting(`${SETTING_PREFIX}.apiKey`),
  ]);

  return {
    url: url?.trim() || ENHANCED_SEARCH_MCP.defaultUrl,
    apiKey: apiKey?.trim() || null,
  };
}

/** 保存配置；apiKey 为空时不覆盖已有密钥 */
export async function saveMcpConfig(input: { url?: string; apiKey?: string }): Promise<void> {
  if (input.url !== undefined) {
    const url = input.url.trim();
    if (url && !/^https?:\/\//i.test(url)) {
      throw new Error('MCP 地址必须以 http:// 或 https:// 开头');
    }
    await putSetting(`${SETTING_PREFIX}.url`, url);
  }

  if (input.apiKey && input.apiKey.trim()) {
    await putSetting(`${SETTING_PREFIX}.apiKey`, input.apiKey.trim());
  }
}

export async function getMcpStatus(): Promise<McpStatus> {
  const config = await getMcpConfig();

  return {
    id: ENHANCED_SEARCH_MCP.id,
    name: ENHANCED_SEARCH_MCP.name,
    description: ENHANCED_SEARCH_MCP.description,
    url: config.url,
    configured: Boolean(config.apiKey),
    apiKeyMasked: config.apiKey ? maskKey(config.apiKey) : '',
  };
}

/** 连接测试：initialize + tools/list，验证密钥、地址与服务可用性 */
export async function testMcpConnection(): Promise<McpTestResult> {
  const config = await getMcpConfig();
  if (!config.apiKey) return { ok: false, error: '尚未配置 API Key' };

  const client = new McpClient({ url: config.url, apiKey: config.apiKey });

  try {
    const startedAt = Date.now();
    const init = await client.initialize();
    const tools = await client.listTools();

    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      protocolVersion: init.protocolVersion,
      serverInfo: init.serverInfo,
      tools: tools.map(tool => ({ name: tool.name, description: tool.description })),
    };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'MCP 连接失败',
    };
  }
}

function extractTextContent(result: McpToolCallResult): string {
  const blocks = Array.isArray(result.content) ? result.content : [];

  return blocks
    .map(block => {
      if (typeof block !== 'object' || block === null) return '';
      const record = block as Record<string, unknown>;
      return record.type === 'text' && typeof record.text === 'string' ? record.text : '';
    })
    .filter(Boolean)
    .join('\n');
}

function toSearchPage(value: unknown): McpSearchPage | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;

  const title = typeof record.title === 'string' ? record.title : '';
  const url = typeof record.url === 'string' ? record.url : '';
  if (!title || !url) return null;

  return {
    title,
    url,
    snippet: typeof record.snippet === 'string' ? record.snippet : '',
    hostname: typeof record.hostname === 'string' ? record.hostname : undefined,
    hostlogo: typeof record.hostlogo === 'string' ? record.hostlogo : undefined,
    images: Array.isArray(record.images)
      ? record.images.filter((image): image is string => typeof image === 'string')
      : undefined,
  };
}

/** 调用 search_pro 做一次联网搜索，结果整理成前端可直接渲染的结构 */
export async function searchWithMcp(query: string): Promise<McpSearchResult> {
  const config = await getMcpConfig();
  if (!config.apiKey) return { ok: false, error: '尚未配置 API Key' };

  const client = new McpClient({
    url: config.url,
    apiKey: config.apiKey,
    timeoutMs: SEARCH_TIMEOUT_MS,
  });

  try {
    const startedAt = Date.now();
    await client.initialize();
    const result = await client.callTool('search_pro', { query });

    const text = extractTextContent(result);
    if (result.isError) {
      return { ok: false, error: text || 'MCP 工具返回错误' };
    }

    let payload: { pages?: unknown; request_id?: unknown; status?: unknown };
    try {
      payload = JSON.parse(text) as typeof payload;
    } catch {
      return { ok: false, error: `MCP 返回内容无法解析：${text.slice(0, 120)}` };
    }

    const pages = (Array.isArray(payload.pages) ? payload.pages : [])
      .map(toSearchPage)
      .filter((page): page is McpSearchPage => page !== null);

    return {
      ok: true,
      query,
      requestId: typeof payload.request_id === 'string' ? payload.request_id : undefined,
      status: typeof payload.status === 'string' ? payload.status : undefined,
      pages,
      raw: payload,
      latencyMs: Date.now() - startedAt,
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'MCP 搜索失败' };
  }
}
