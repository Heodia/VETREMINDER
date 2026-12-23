import React, { useEffect, useState } from 'react';
import { CheckCircle2, ExternalLink, KeyRound, Trash2 } from 'lucide-react';
import { deleteGeminiApiKey, getStoredGeminiApiKey, saveGeminiApiKey } from '../lib/standalone/engine';
import { UsageStatsPanel } from './UsageStatsPanel';

export function StandaloneSettingsView() {
  const [hasKey, setHasKey] = useState(() => Boolean(getStoredGeminiApiKey()));
  const [draft, setDraft] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const sync = () => setHasKey(Boolean(getStoredGeminiApiKey()));
    window.addEventListener('vetreminder:gemini-key-changed', sync);
    return () => window.removeEventListener('vetreminder:gemini-key-changed', sync);
  }, []);

  const save = () => {
    setError(null); setMessage(null);
    try {
      saveGeminiApiKey(draft);
      setDraft(''); setHasKey(true);
      setMessage('Đã lưu Gemini API key trên thiết bị này. Bạn có thể tra cứu ngay.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không lưu được Gemini API key.');
    }
  };

  return (
    <div className="space-y-4 pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:pb-16">
      <section className="rounded-2xl border border-teal-900/10 bg-white p-4 sm:p-6 shadow-sm space-y-4">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900"><KeyRound className="h-5 w-5 text-[#0F766E]" />Gemini API key cá nhân</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Bản Web/Android này không dùng máy chủ của tác giả. Mỗi người tự nhập Gemini API key của mình; key chỉ lưu trong bộ nhớ cục bộ của trình duyệt/thiết bị này, không gửi cho tác giả và chỉ được gửi trực tiếp tới Google khi tra cứu.
          </p>
          <a href="https://aistudio.google.com/apikey" target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1.5 text-sm font-semibold text-[#0F766E] hover:underline">
            Tạo hoặc lấy Gemini API key tại Google AI Studio <ExternalLink className="h-4 w-4" />
          </a>
        </div>

        {hasKey && <p className="flex items-center gap-2 rounded-xl bg-teal-50 p-3 text-sm font-medium text-teal-900"><CheckCircle2 className="h-4 w-4" />Thiết bị này đã có Gemini API key.</p>}

        <label className="block text-sm font-semibold text-slate-800" htmlFor="gemini-api-key">{hasKey ? 'Thay Gemini API key' : 'Nhập Gemini API key'}</label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="gemini-api-key" type="password" autoComplete="off" autoCapitalize="none" spellCheck={false}
            value={draft} onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') save(); }}
            placeholder="Dán Gemini API key của bạn"
            className="min-h-[48px] flex-1 rounded-xl border border-slate-300 px-3.5 text-base outline-none focus:border-[#0F766E] focus:ring-2 focus:ring-teal-100"
          />
          <button type="button" onClick={save} disabled={!draft.trim()} className="min-h-[48px] rounded-xl bg-[#0F766E] px-5 font-semibold text-white disabled:opacity-50">Lưu key</button>
          {hasKey && (
            <button type="button" onClick={() => { deleteGeminiApiKey(); setHasKey(false); setMessage('Đã xóa Gemini API key khỏi thiết bị này.'); }} className="inline-flex min-h-[48px] items-center justify-center gap-1.5 rounded-xl border border-red-200 px-4 font-semibold text-red-700 hover:bg-red-50">
              <Trash2 className="h-4 w-4" />Xóa key
            </button>
          )}
        </div>
        {message && <p role="status" className="text-sm font-medium text-teal-800">{message}</p>}
        {error && <p role="alert" className="text-sm font-medium text-red-700">{error}</p>}
        <p className="text-xs leading-relaxed text-slate-500">Không chia sẻ key cho người khác. Nếu dùng máy chung, hãy xóa key sau khi dùng. Lượt tra cứu dùng quota/giới hạn của chính key này.</p>
      </section>
      <UsageStatsPanel />
    </div>
  );
}
