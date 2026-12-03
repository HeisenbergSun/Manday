/**
 * AI 侧边栏 — 主入口（承载 80% AI 场景），对接 WorkBuddy 企业版 SSE 流
 * 交互铁律：AI 返回的写工具调用 → 渲染预览确认卡片 → 确认后走 /ai/tool/confirm
 */
import { useState, useRef } from 'react';
import { aiChatStream, api } from '../api';
import { Icon } from './Icons';
import { t } from '../i18n';

interface Msg { role: 'user' | 'ai'; content: string; confirm?: { toolCallId: string; tool: string; summary: string; payload: unknown }; applied?: boolean; }

export function AiSidebar({ boardId }: { boardId?: string }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const boxRef = useRef<HTMLDivElement>(null);

  const scroll = () => requestAnimationFrame(() => boxRef.current?.scrollTo(0, 1e9));

  async function send(text?: string) {
    const q = (text ?? input).trim();
    if (!q || busy) return;
    setInput(''); setBusy(true); setErr('');
    setMsgs((m) => [...m, { role: 'user', content: q }, { role: 'ai', content: '' }]); scroll();

    let reader: ReadableStreamDefaultReader<Uint8Array>;
    try {
      reader = await aiChatStream(boardId, q);
    } catch (e) {
      setErr(`AI ${t('请求失败：')}${(e as Error).message}`);
      setMsgs((m) => [...m, { role: 'ai', content: `${t('请求失败：')}${(e as Error).message}` }]);
      setBusy(false);
      return;
    }
    const decoder = new TextDecoder();
    let buffer = '';          // 未切分完的 SSE 字节残留
    let full = '';            // 已累积的 AI 文本
    let confirm: Msg['confirm'] | undefined;

    const sync = () => {
      setMsgs((m) => {
        const n = [...m];
        const last = n[n.length - 1];
        n[n.length - 1] = {
          role: 'ai',
          content: full + (confirm ? '\n' + t('（写操作需要你确认）') : ''),
          confirm: confirm ?? last.confirm,
        };
        return n;
      });
      scroll();
    };

    // 标准 SSE 解析：按 \n\n 切事件，事件内多条 data: 行用 \n 拼接（后端把文本里的 \n 编码成 \ndata: ）
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: true });
      if (done) buffer += decoder.decode(); // flush 剩余多字节
      let idx: number;
      while ((idx = buffer.indexOf('\n\n')) >= 0) {
        const evt = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const data = evt
          .split('\n')
          .filter((l) => l.startsWith('data: '))
          .map((l) => l.slice(6))
          .join('\n');
        if (data.startsWith('[TOOL_CALL] ')) {
          try {
            const call = JSON.parse(data.slice('[TOOL_CALL] '.length));
            confirm = { toolCallId: call.id, tool: call.tool, summary: call.summary, payload: call.payload };
          } catch { /* 忽略坏帧 */ }
        } else if (data && data !== '[DONE]') {
          full += data;
        }
      }
      sync();
      if (done) break;
    }
    setBusy(false);
  }

  /** 用户点"确认执行"——真正写入复用普通 API（ACL 再校验），AI 无独立写通道 */
  async function applyConfirm(mi: number) {
    const msg = msgs[mi];
    try {
      await api.aiConfirmTool(msg.confirm!.toolCallId);
      setMsgs((m) => { const n = [...m]; n[mi] = { ...n[mi], applied: true, confirm: undefined }; return n; });
      // 刷新当前看板（写入已落库）
      window.dispatchEvent(new Event('manday:refresh-board'));
    } catch (e) {
      setMsgs((m) => { const n = [...m]; n[mi] = { ...n[mi], content: (n[mi].content ?? '') + `\n⚠️ ${t('执行失败：')}${(e as Error).message}` }; return n; });
    }
  }

  return (
    <aside style={{
      width: 380, background: 'var(--bg-surface)', borderLeft: '1px solid var(--border)', display: 'flex',
      flexDirection: 'column', flexShrink: 0,
    }}>
      <header style={{ padding: '12px 16px', borderBottom: '1px solid var(--border)', display: 'flex', gap: 10, alignItems: 'center' }}>
        <div style={{ width: 30, height: 30, borderRadius: 9, background: 'linear-gradient(135deg,#4f6ef7,#9d3dd7)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="sparkle" size={16} color="#fff" strokeWidth={2.2} /></div>
        <div>
          <div style={{ fontSize: 14, fontWeight: 700 }}>{t('AI 助手')} · WorkBuddy</div>
          <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{t('可读取看板数据回答逾期 / 负荷等问题')}</div>
        </div>
      </header>

      <div ref={boxRef} style={{ flex: 1, overflowY: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}>
        {msgs.map((m, i) => (
          <div key={i} data-role={m.role} style={{
            maxWidth: '88%', padding: '10px 13px', borderRadius: 12, fontSize: 13, whiteSpace: 'pre-wrap',
            alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
            background: m.role === 'user' ? '#4f6ef7' : '#f6f7fb', color: m.role === 'user' ? '#fff' : '#25272c',
            border: m.role === 'user' ? 'none' : '1px solid var(--border)',
          }}>
            {m.content}
            {m.confirm && !m.applied && (
              <div style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 10, marginTop: 8, background: 'var(--bg-surface)', fontSize: 12 }}>
                <b>✍️ {t('待确认')}：{m.confirm.tool}</b>
                <div style={{ color: 'var(--text-secondary)', marginTop: 4 }}>{m.confirm.summary}</div>
                <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', marginTop: 8 }}>
                  <button onClick={() => setMsgs((n) => { const x = [...n]; x[i] = { ...x[i], applied: false, confirm: undefined }; return x; })}
                    style={{ padding: '4px 11px', borderRadius: 6, border: '1px solid var(--border)', background: 'none', cursor: 'pointer' }}>{t('取消')}</button>
                  <button onClick={() => applyConfirm(i)}
                    style={{ padding: '4px 11px', borderRadius: 6, border: 'none', background: '#4f6ef7', color: '#fff', cursor: 'pointer' }}>{t('确认执行')}</button>
                </div>
              </div>
            )}
            {m.applied && <div style={{ color: '#00c875', fontWeight: 600, fontSize: 12, marginTop: 6 }}>✓ {t('已执行')}（source: ai，{t('可在审计日志追溯并撤销')}）</div>}
          </div>
        ))}
        {busy && <div style={{ alignSelf: 'flex-start', color: 'var(--text-secondary)', fontSize: 13 }}>{t('AI 正在查询…')}</div>}
      </div>

      <div style={{ padding: 12, borderTop: '1px solid var(--border)' }}>
        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
          {[t('哪些任务逾期了？'), t('各成员工作负荷如何？'), t('生成本周进展周报')].map((s) => (
            <button key={s} onClick={() => send(s)}
              style={{ fontSize: 12, color: '#4f6ef7', background: 'var(--primary-soft)', border: 'none', borderRadius: 14, padding: '5px 11px', cursor: 'pointer' }}>{s}</button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
          <textarea value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }}
            placeholder={t('问我任何关于这个 Board 的问题…（Enter 发送，Shift+Enter 换行）')}
            style={{ flex: 1, height: 64, border: '1px solid var(--border)', borderRadius: 10, padding: '9px 12px',
              fontSize: 13, resize: 'none', outline: 'none', fontFamily: 'inherit', boxSizing: 'border-box' }} />
          <button onClick={() => send()} disabled={busy || !input.trim()}
            title={t('发送')}
            style={{
              height: 40, padding: '0 16px', borderRadius: 10, border: 'none',
              background: busy || !input.trim() ? '#c9d3fb' : '#4f6ef7', color: '#fff',
              cursor: busy || !input.trim() ? 'not-allowed' : 'pointer',
              fontSize: 13, fontWeight: 600, flexShrink: 0,
            }}>{busy ? '…' : t('发送')}</button>
        </div>
        {err && <div style={{ marginTop: 8, color: '#e2445c', fontSize: 12 }}>{err}</div>}
      </div>
    </aside>
  );
}
