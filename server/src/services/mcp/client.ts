/**
 * 极简 MCP 客户端（Streamable HTTP 传输）。
 * 只实现本项目需要的 initialize / tools/list / tools/call，
 * 响应体同时兼容 application/json 与 text/event-stream（SSE）两种形式。
 */

const DEFAULT_TIMEOUT_MS = 30_000;
const PROTOCOL_VERSION = '2025-03-26';

export interface McpServerInfo {
  name: string;
  version: string;
}

export interface McpTool {
  name: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
}

export interface McpInitializeResult {
  protocolVersion: string;
  serverInfo: McpServerInfo;
  capabilities?: Record<string, unknown>;
}

export interface McpToolCallResult {
  content?: unknown[];
  isError?: boolean;
  [key: string]: unknown;
}

interface JsonRpcError {
  code: number;
  message: string;
}

interface JsonRpcMessage<T> {
  jsonrpc: '2.0';
  id?: number | string;
  result?: T;
  error?: JsonRpcError;
}

export interface McpClientOptions {
  url: string;
  apiKey: string;
  timeoutMs?: number;
}

function parseSseMessages(raw: string): JsonRpcMessage<unknown>[] {
  const messages: JsonRpcMessage<unknown>[] = [];

  for (const event of raw.split(/\r?\n\r?\n/)) {
    const data = event
      .split(/\r?\n/)
      .filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).trimStart())
      .join('\n')
      .trim();
    if (!data) continue;

    try {
      messages.push(JSON.parse(data) as JsonRpcMessage<unknown>);
    } catch {
      // 忽略心跳等非 JSON 数据
    }
  }

  return messages;
}

export class McpClient {
  private readonly url: string;
  private readonly apiKey: string;
  private readonly timeoutMs: number;
  private sessionId?: string;
  private nextId = 1;

  constructor(options: McpClientOptions) {
    this.url = options.url;
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  async initialize(): Promise<McpInitializeResult> {
    const result = await this.request<McpInitializeResult>('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'hot-monitor', version: '1.0.0' },
    });

    // 通知服务端客户端已就绪，部分实现会忽略该通知
    await this.notify('notifications/initialized').catch(() => undefined);

    return result;
  }

  async listTools(): Promise<McpTool[]> {
    const result = await this.request<{ tools?: McpTool[] }>('tools/list', {});
    return result.tools ?? [];
  }

  async callTool(name: string, args: Record<string, unknown> = {}): Promise<McpToolCallResult> {
    return this.request<McpToolCallResult>('tools/call', { name, arguments: args });
  }

  private async request<T>(method: string, params: unknown): Promise<T> {
    const id = this.nextId++;
    const messages = await this.send({ jsonrpc: '2.0', id, method, params });
    const message = messages.find(item => item.id === id) ?? messages.find(item => item.result !== undefined || item.error);

    if (!message) throw new Error(`MCP ${method} 响应异常：未找到匹配的 JSON-RPC 消息`);
    if (message.error) {
      throw new Error(`MCP ${method} 调用失败：${message.error.message}（${message.error.code}）`);
    }
    if (message.result === undefined) throw new Error(`MCP ${method} 未返回结果`);

    return message.result as T;
  }

  private async notify(method: string): Promise<void> {
    await this.send({ jsonrpc: '2.0', method });
  }

  private async send(payload: Record<string, unknown>): Promise<JsonRpcMessage<unknown>[]> {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      Authorization: `Bearer ${this.apiKey}`,
    };
    if (this.sessionId) headers['Mcp-Session-Id'] = this.sessionId;

    const response = await fetch(this.url, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(this.timeoutMs),
    });

    const sessionId = response.headers.get('mcp-session-id');
    if (sessionId) this.sessionId = sessionId;

    if (!response.ok) {
      const detail = (await response.text().catch(() => '')).slice(0, 200);
      throw new Error(`MCP 请求失败：HTTP ${response.status}${detail ? `：${detail}` : ''}`);
    }

    const raw = await response.text();
    if (!raw.trim()) return [];

    const contentType = response.headers.get('content-type') ?? '';
    if (contentType.includes('text/event-stream')) return parseSseMessages(raw);

    return [JSON.parse(raw) as JsonRpcMessage<unknown>];
  }
}
