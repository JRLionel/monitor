import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { mcpApi, type McpSearchResult } from '../services/api';

interface MCPTestDialogProps {
  onClose: () => void;
}

interface McpMessage {
  id: number;
  query: string;
  status: 'loading' | 'success' | 'error';
  result?: McpSearchResult;
  error?: string;
}

export default function MCPTestDialog({ onClose }: MCPTestDialogProps) {
  const [input, setInput] = useState('');
  const [messages, setMessages] = useState<McpMessage[]>([]);
  const [sending, setSending] = useState(false);
  const [expandedRaw, setExpandedRaw] = useState<Set<number>>(new Set());
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [onClose]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages]);

  const toggleRaw = (id: number) => {
    setExpandedRaw(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSend = async (event: React.FormEvent) => {
    event.preventDefault();
    const query = input.trim();
    if (!query || sending) return;

    const id = Date.now();
    setInput('');
    setSending(true);
    setMessages(prev => [...prev, { id, query, status: 'loading' }]);

    try {
      const result = await mcpApi.search(query);
      setMessages(prev =>
        prev.map(item =>
          item.id === id
            ? { ...item, status: result.ok ? 'success' : 'error', result, error: result.error }
            : item
        )
      );
    } catch (error) {
      setMessages(prev =>
        prev.map(item =>
          item.id === id
            ? { ...item, status: 'error', error: error instanceof Error ? error.message : '请求失败' }
            : item
        )
      );
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, y: 12, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        className="flex h-[82vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#dfe6ec] bg-white"
        onClick={event => event.stopPropagation()}
      >
        <div className="flex items-start justify-between border-b border-[#edf1f5] px-6 py-5">
          <div>
            <p className="tech-label">MCP / 联网搜索测试</p>
            <h3 className="font-display mt-1.5 text-[22px] leading-none tracking-tight text-[#0b1726]">
              阿里云 EnhancedSearch
            </h3>
            <p className="mt-2 text-xs text-[#8a99a8]">
              调用 MCP 工具 search_pro · 仅供连通性验证，不写入热点库
            </p>
          </div>
          <div className="flex items-center gap-1">
            {messages.length > 0 && (
              <button
                onClick={() => setMessages([])}
                disabled={sending}
                className="icon-btn-ghost is-danger"
                aria-label="清空记录"
                title="清空记录"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
            <button
              onClick={onClose}
              className="icon-btn-ghost"
              aria-label="关闭"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div ref={listRef} className="min-h-0 flex-1 space-y-4 overflow-y-auto px-6 py-5">
          {messages.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
              <Sparkles className="h-8 w-8 text-[#9aa8b5]" />
              <p className="text-sm text-[#5c6f82]">输入一个查询，点击发送调用 MCP</p>
              <p className="max-w-sm text-xs text-[#9aa8b5]">
                例如：Claude Opus 4.5 发布、Vibe Coding 最新进展
              </p>
            </div>
          ) : (
            messages.map(message => (
              <div key={message.id} className="space-y-2.5">
                <div className="flex justify-end">
                  <div className="max-w-[80%] rounded-2xl rounded-br-sm bg-gradient-to-r from-blue-600 to-cyan-500 px-4 py-2.5 text-sm text-white shadow-sm">
                    {message.query}
                  </div>
                </div>

                <div className="rounded-2xl border border-[#e3e9ef] bg-[#f9fbfc] p-4">
                  {message.status === 'loading' && (
                    <div className="flex items-center gap-2 text-sm text-[#5c6f82]">
                      <div className="h-4 w-4 animate-spin rounded-full border-2 border-blue-500/30 border-t-blue-500" />
                      正在调用 search_pro…
                    </div>
                  )}

                  {message.status === 'error' && (
                    <div className="flex items-start gap-2 text-sm text-red-600">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span className="break-all">{message.error || '调用失败'}</span>
                    </div>
                  )}

                  {message.status === 'success' && message.result && (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#8a99a8]">
                        <span className="font-medium text-[#33475b]">
                          {message.result.pages?.length ?? 0} 条结果
                        </span>
                        {typeof message.result.latencyMs === 'number' && (
                          <span>· {message.result.latencyMs} ms</span>
                        )}
                        {message.result.requestId && <span>· {message.result.requestId}</span>}
                        {message.result.raw !== undefined && (
                          <button
                            onClick={() => toggleRaw(message.id)}
                            className="btn btn-ghost btn-xs ml-auto"
                          >
                            {expandedRaw.has(message.id) ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                            原始 JSON
                          </button>
                        )}
                      </div>

                      {(message.result.pages?.length ?? 0) === 0 ? (
                        <p className="text-sm text-[#6f8194]">没有搜索到结果</p>
                      ) : (
                        <div className="space-y-2.5">
                          {message.result.pages?.map((page, index) => (
                            <div
                              key={`${message.id}-${index}`}
                              className="rounded-xl border border-[#e3e9ef] bg-white p-3.5"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <a
                                  href={page.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-sm font-medium text-[#0b1726] transition-colors hover:text-[#1d4ed8]"
                                >
                                  {page.title}
                                </a>
                                <ExternalLink className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#9aa8b5]" />
                              </div>
                              {page.snippet && (
                                <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed text-[#5c6f82]">
                                  {page.snippet}
                                </p>
                              )}
                              <div className="mt-2 flex items-center gap-2 text-[11px] text-[#8a99a8]">
                                {page.hostlogo && (
                                  <img
                                    src={page.hostlogo}
                                    alt=""
                                    className="h-3.5 w-3.5 rounded-sm object-contain"
                                    loading="lazy"
                                  />
                                )}
                                <span>{page.hostname || page.url}</span>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {expandedRaw.has(message.id) && (
                        <pre className="max-h-64 overflow-auto rounded-xl bg-[#0b1726] p-3 text-[11px] leading-relaxed text-[#c6d3e1]">
                          {JSON.stringify(message.result.raw, null, 2)}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ))
          )}
        </div>

        <form onSubmit={handleSend} className="border-t border-[#edf1f5] px-6 py-4">
          <div className="flex gap-3">
            <input
              type="text"
              value={input}
              onChange={event => setInput(event.target.value)}
              placeholder="输入要在全网搜索的内容…"
              maxLength={500}
              className="flex-1 rounded-xl border border-[#d7e0e8] bg-[#eef2f6] px-4 py-3 text-sm text-[#0b1726] placeholder-[#9aa8b5] transition-all focus:border-blue-500/50 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
            />
            <motion.button
              type="submit"
              disabled={sending || !input.trim()}
              className="btn btn-accent btn-lg"
            >
              {sending ? (
                <div className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white" />
              ) : (
                <Send className="h-4 w-4" />
              )}
              发送
            </motion.button>
          </div>
        </form>
      </motion.div>
    </div>
  );
}
