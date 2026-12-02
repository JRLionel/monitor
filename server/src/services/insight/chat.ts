// 资讯判定 / 日报总述共用的 LLM 调用小工具：外层超时 + 有限重试 + 退避。
// 业务逻辑（prompt、解析、落库）留在 score.ts / daily.ts，这里只做调用护栏。

import type { ChatMessage, ChatProvider } from '../llm/types.js';

export interface ActiveChat {
  provider: ChatProvider;
  model: string;
}

export interface ChatCallOptions {
  temperature?: number;
  maxTokens?: number;
  /** 外层超时（毫秒）。适配器自身也有 30s 超时，这里多一层保证单条不会卡死整批。 */
  timeoutMs?: number;
  /** 失败后的额外重试次数（0 表示只调用一次）。 */
  retries?: number;
  retryDelayMs?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`AI 调用超时（${Math.round(timeoutMs / 1000)}s）`));
    }, timeoutMs);

    promise.then(
      value => {
        clearTimeout(timer);
        resolve(value);
      },
      error => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

/**
 * 调用当前激活的 Provider。失败时按 `retries` 重试，最终仍失败则抛出最后一次错误，
 * 由调用方决定「保持 pending 下轮重试」还是「模板兜底」。
 */
export async function callChat(
  active: ActiveChat,
  messages: ChatMessage[],
  options: ChatCallOptions = {}
): Promise<string> {
  const {
    temperature = 0.2,
    maxTokens = 800,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    retries = 0,
    retryDelayMs = 500,
  } = options;

  let lastError: unknown;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      return await withTimeout(
        active.provider.chat({
          model: active.model,
          messages,
          temperature,
          maxTokens,
        }),
        timeoutMs
      );
    } catch (error) {
      lastError = error;
      if (attempt < retries) {
        await sleep(retryDelayMs);
      }
    }
  }

  throw lastError instanceof Error ? lastError : new Error('AI 调用失败');
}
