import {
  AlertCircle,
  Bot,
  Loader2,
  RotateCcw,
  Send,
  Sparkles,
  User,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';
import DocumentKnowledgePanel from '../components/ai/DocumentKnowledgePanel';
import SectionHeader from '../components/common/SectionHeader';

const SUGGESTED_QUESTIONS = [
  'Give me a company-wide summary across all departments.',
  'What are our total Sales and top-performing zones?',
  'What is our total Inventory quantity and stock value?',
  'How many containers and shipments do we have in Imports?',
];

const WELCOME_MESSAGE = {
  id: 'welcome',
  role: 'assistant',
  content:
    "Hi, I'm Shahbaz, your AI assistant for IG International. I can help you understand company data, analyse sales, inventory, imports and logistics, compare business performance, and answer your general questions. What would you like to know today?",
};

function renderInlineFormatting(text) {
  const parts = String(text).split(/(\*\*[^*]+\*\*|`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-semibold text-navy-900">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith('`') && part.endsWith('`')) {
      return (
        <code
          key={idx}
          className="rounded bg-slate-100 px-1 py-0.5 font-mono text-[11px] text-navy-900"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    return part;
  });
}

function FormattedMessage({ content }) {
  const lines = String(content || '').split('\n');
  const blocks = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i].trim();

    if (!line) {
      i += 1;
      continue;
    }

    // Markdown table block
    if (
      line.startsWith('|') &&
      i + 1 < lines.length &&
      /^\|[\s:-]+\|/.test(lines[i + 1].trim())
    ) {
      const headerCells = line
        .split('|')
        .slice(1, -1)
        .map((c) => c.trim());
      i += 2; // skip header and separator
      const bodyRows = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const cells = lines[i]
          .trim()
          .split('|')
          .slice(1, -1)
          .map((c) => c.trim());
        bodyRows.push(cells);
        i += 1;
      }
      blocks.push({ type: 'table', headers: headerCells, rows: bodyRows });
      continue;
    }

    // Bullet list block
    if (/^[-*•]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*•]\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    // Numbered list block
    if (/^\d+\.\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    // Heading or paragraph
    if (/^#{1,3}\s+/.test(line)) {
      blocks.push({
        type: 'heading',
        text: line.replace(/^#{1,3}\s+/, ''),
      });
      i += 1;
      continue;
    }

    blocks.push({ type: 'p', text: lines[i] });
    i += 1;
  }

  return (
    <div className="space-y-2.5 text-xs leading-relaxed sm:text-sm">
      {blocks.map((block, idx) => {
        if (block.type === 'heading') {
          return (
            <p key={idx} className="font-semibold text-navy-900">
              {renderInlineFormatting(block.text)}
            </p>
          );
        }
        if (block.type === 'ul') {
          return (
            <ul key={idx} className="list-disc space-y-1 pl-5">
              {block.items.map((item, j) => (
                <li key={j}>{renderInlineFormatting(item)}</li>
              ))}
            </ul>
          );
        }
        if (block.type === 'ol') {
          return (
            <ol key={idx} className="list-decimal space-y-1 pl-5">
              {block.items.map((item, j) => (
                <li key={j}>{renderInlineFormatting(item)}</li>
              ))}
            </ol>
          );
        }
        if (block.type === 'table') {
          return (
            <div
              key={idx}
              className="w-full overflow-x-auto rounded-lg border border-slate-200"
            >
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50">
                    {block.headers.map((h, hIdx) => (
                      <th
                        key={hIdx}
                        className="px-3 py-2 font-semibold text-slate-600"
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {block.rows.map((row, rIdx) => (
                    <tr key={rIdx}>
                      {row.map((cell, cIdx) => (
                        <td key={cIdx} className="px-3 py-2 text-slate-700">
                          {renderInlineFormatting(cell)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          );
        }
        return <p key={idx}>{renderInlineFormatting(block.text)}</p>;
      })}
    </div>
  );
}

export default function AiAssistantPage() {
  const [messages, setMessages] = useState([WELCOME_MESSAGE]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  const sendQuestion = async (questionText) => {
    const trimmed = questionText.trim();
    if (!trimmed || sending) return;

    setErrorMsg('');
    const userMsg = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: trimmed,
    };
    const historyPayload = messages
      .filter((m) => m.id !== 'welcome' && !m.failed)
      .slice(-8)
      .map((m) => ({ role: m.role, content: m.content }));

    setMessages((prev) => [...prev, userMsg]);
    setInput('');
    setSending(true);

    try {
      const res = await apiRequest('/api/ai/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: trimmed,
          history: historyPayload,
        }),
      });

      const assistantMsg = {
        id: `ai-${Date.now()}`,
        role: 'assistant',
        content:
          res.reply ||
          'No answer was returned. Please try rephrasing your question.',
        toolsUsed: Array.isArray(res.toolsUsed) ? res.toolsUsed : [],
        sources: Array.isArray(res.sources) ? res.sources : [],
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      // Mark the failed user message so subsequent turns do not send an orphaned user turn in history.
      setMessages((prev) =>
        prev.map((m) => (m.id === userMsg.id ? { ...m, failed: true } : m)),
      );
      setErrorMsg(
        err.message ||
          'Unable to reach the AI Assistant right now. Please try again.',
      );
    } finally {
      setSending(false);
    }
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    sendQuestion(input);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendQuestion(input);
    }
  };

  const handleClearConversation = () => {
    setMessages([WELCOME_MESSAGE]);
    setErrorMsg('');
  };

  return (
    <div className="flex flex-col gap-5">
      <SectionHeader
        title="AI Assistant"
        description="Ask business questions backed by live data across your permitted departments."
        actions={
          <button
            type="button"
            onClick={handleClearConversation}
            disabled={sending || messages.length <= 1}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-navy-900 shadow-xs hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Clear Conversation
          </button>
        }
      />

      {/* Suggested Questions */}
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs">
        <div className="mb-2.5 flex items-center gap-2 text-xs font-semibold text-navy-900">
          <Sparkles className="h-4 w-4 text-orchard-700" />
          <span>Suggested Questions</span>
        </div>
        <div className="flex flex-wrap gap-2">
          {SUGGESTED_QUESTIONS.map((q) => (
            <button
              key={q}
              type="button"
              disabled={sending}
              onClick={() => sendQuestion(q)}
              className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-left text-xs font-medium text-navy-900 transition-colors hover:border-navy-700/30 hover:bg-navy-50 disabled:opacity-50"
            >
              {q}
            </button>
          ))}
        </div>
      </section>

      {/* Chat Container */}
      <section className="flex min-h-[420px] max-h-[65vh] flex-col rounded-xl border border-slate-200 bg-white shadow-xs">
        <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-5">
          {messages.map((msg) => {
            const isUser = msg.role === 'user';
            return (
              <div
                key={msg.id}
                className={`flex items-start gap-3 ${
                  isUser ? 'flex-row-reverse' : ''
                }`}
              >
                <div
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border ${
                    isUser
                      ? 'border-navy-900 bg-navy-900 text-white'
                      : 'border-orchard-700/20 bg-orchard-50 text-orchard-700'
                  }`}
                >
                  {isUser ? (
                    <User className="h-4 w-4" />
                  ) : (
                    <Bot className="h-4 w-4" />
                  )}
                </div>

                <div
                  className={`max-w-[85%] rounded-xl px-4 py-3 sm:max-w-[78%] ${
                    isUser
                      ? 'bg-navy-900 text-white'
                      : 'border border-slate-200 bg-slate-50/70 text-slate-800'
                  }`}
                >
                  {isUser ? (
                    <p className="whitespace-pre-wrap text-xs leading-relaxed sm:text-sm">
                      {msg.content}
                    </p>
                  ) : (
                    <>
                      <FormattedMessage content={msg.content} />
                      {Array.isArray(msg.sources) && msg.sources.length > 0 && (
                        <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-slate-200/80 pt-2">
                          <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                            Sources:
                          </span>
                          {msg.sources.map((src, sIdx) => (
                            <span
                              key={`${src.documentId}-${sIdx}`}
                              className="inline-flex items-center rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-navy-900"
                            >
                              {src.documentName}
                              {src.sectionLabel
                                ? ` (${src.sectionLabel})`
                                : src.pageNumber
                                  ? ` (Page ${src.pageNumber})`
                                  : ''}
                            </span>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}

          {sending && (
            <div className="flex items-start gap-3">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-orchard-700/20 bg-orchard-50 text-orchard-700">
                <Bot className="h-4 w-4" />
              </div>
              <div className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50/70 px-4 py-3 text-xs font-medium text-slate-600">
                <Loader2 className="h-4 w-4 animate-spin text-navy-800" />
                <span>Analyzing live business data...</span>
              </div>
            </div>
          )}

          <div ref={bottomRef} />
        </div>

        {errorMsg && (
          <div className="mx-4 mb-3 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800 sm:mx-5">
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        <form
          onSubmit={handleSubmit}
          className="flex items-end gap-2.5 border-t border-slate-200 bg-slate-50/60 p-3 sm:p-4"
        >
          <textarea
            rows={2}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            disabled={sending}
            maxLength={1000}
            placeholder="Ask about sales totals, inventory stock, import containers, or any product... (Enter to send, Shift+Enter for new line)"
            className="min-h-11 flex-1 resize-none rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-navy-800 focus:outline-none sm:text-sm"
          />
          <button
            type="submit"
            disabled={sending || !input.trim()}
            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-navy-800 disabled:cursor-not-allowed disabled:opacity-55 sm:text-sm"
          >
            <Send className="h-4 w-4" />
            <span>Send</span>
          </button>
        </form>
      </section>

      {/* Persistent RAG Document Knowledge Base */}
      <DocumentKnowledgePanel />
    </div>
  );
}
