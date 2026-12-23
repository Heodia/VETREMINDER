import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { BarChart3, Download, Loader2, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import { recentSaigonDates } from '../lib/analytics';
import { auth, fetchUsageDailyStats, isVerifiedAdminUser, signInWithGoogle, signOutAdmin } from '../lib/firebase';
import type { UsageDailyStats } from '../types/lookup';

function sum(rows: UsageDailyStats[], field: keyof UsageDailyStats): number {
  return rows.reduce((total, row) => total + (typeof row[field] === 'number' ? row[field] : 0), 0);
}

export function UsageStatsPanel() {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [days, setDays] = useState<1 | 7 | 30>(7);
  const [rows, setRows] = useState<UsageDailyStats[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => onAuthStateChanged(auth, (next) => { setUser(next); setAuthReady(true); }), []);
  const isAdmin = Boolean(user && isVerifiedAdminUser());

  const load = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true); setError(null);
    try { setRows(await fetchUsageDailyStats(recentSaigonDates(days))); }
    catch { setError('Không tải được thống kê. Hãy kiểm tra quyền quản trị, Firestore Rules và mạng.'); }
    finally { setLoading(false); }
  }, [days, isAdmin]);

  useEffect(() => { void load(); }, [load]);

  const totals = useMemo(() => ({
    total: sum(rows, 'total'), web: sum(rows, 'web'), pc: sum(rows, 'pc'), android: sum(rows, 'android'),
    drug: sum(rows, 'drug'), protocol: sum(rows, 'protocol'), other: sum(rows, 'other'),
    found: sum(rows, 'found'), notFound: sum(rows, 'notFound'), policyBlocked: sum(rows, 'policyBlocked'),
  }), [rows]);
  const maxDaily = Math.max(1, ...rows.map((row) => row.total));

  const exportCsv = () => {
    const header = 'date,total,web,pc,android,drug,protocol,other,found,not_found,policy_blocked';
    const lines = rows.map((r) => [r.date, r.total, r.web, r.pc, r.android, r.drug, r.protocol, r.other, r.found, r.notFound, r.policyBlocked].join(','));
    const blob = new Blob([[header, ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = `vetreminder-usage-${days}-days.csv`; link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="rounded-2xl border border-teal-900/10 bg-white p-4 sm:p-6 shadow-sm space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-bold text-slate-900"><BarChart3 className="h-5 w-5 text-[#0F766E]" />Thống kê sử dụng</h2>
          <p className="mt-1 text-sm text-slate-600">Ẩn danh theo ngày (Asia/Saigon), nền tảng, loại tra cứu và kết quả. Không lưu câu hỏi, câu trả lời hay Gemini key.</p>
        </div>
        {isAdmin && (
          <div className="flex gap-2">
            <button type="button" onClick={() => void load()} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 px-3 text-sm font-medium hover:bg-slate-50"><RefreshCw className="h-4 w-4" />Làm mới</button>
            <button type="button" onClick={exportCsv} disabled={!rows.length} className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-[#0F766E] px-3 text-sm font-semibold text-white disabled:opacity-50"><Download className="h-4 w-4" />CSV</button>
          </div>
        )}
      </div>

      {!authReady ? <p className="flex items-center gap-2 text-sm text-slate-600"><Loader2 className="h-4 w-4 animate-spin" />Đang kiểm tra đăng nhập…</p>
      : !isAdmin ? (
        <div className="rounded-xl bg-teal-50 p-4 text-sm text-slate-700 space-y-3">
          <p className="flex gap-2"><ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#0F766E]" />Chỉ tài khoản quản trị đã xác thực mới xem được số liệu tổng hợp.</p>
          {user && <p>Bạn đang đăng nhập bằng tài khoản không có quyền quản trị.</p>}
          <button type="button" onClick={() => void signInWithGoogle().catch(() => setError('Không đăng nhập được bằng Google trên thiết bị này. Hãy thử trên trình duyệt web.'))} className="min-h-[44px] rounded-lg bg-[#0F766E] px-4 font-semibold text-white">Đăng nhập quản trị bằng Google</button>
          {error && <p role="alert" className="text-red-700">{error}</p>}
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl bg-slate-100 p-1">
              {([1, 7, 30] as const).map((value) => (
                <button key={value} type="button" onClick={() => setDays(value)} className={`min-h-[38px] rounded-lg px-3.5 text-sm font-semibold ${days === value ? 'bg-white text-[#0f3d3e] shadow-sm' : 'text-slate-600'}`}>{value === 1 ? 'Hôm nay' : `${value} ngày`}</button>
              ))}
            </div>
            <button type="button" onClick={() => void signOutAdmin()} className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 hover:text-slate-900"><LogOut className="h-4 w-4" />Đăng xuất</button>
          </div>
          {loading ? <p className="flex items-center gap-2 text-sm text-slate-600"><Loader2 className="h-4 w-4 animate-spin" />Đang tải thống kê…</p> : error ? <p role="alert" className="text-sm text-red-700">{error}</p> : (
            <>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                {[['Tổng lượt', totals.total], ['Web', totals.web], ['PC', totals.pc], ['Android', totals.android], ['Tra thuốc', totals.drug], ['Tra phác đồ', totals.protocol], ['Tìm thấy', totals.found], ['Không thấy/chặn', totals.notFound + totals.policyBlocked]].map(([label, value]) => (
                  <div key={label} className="rounded-xl bg-teal-50/80 p-3"><div className="text-xs font-medium text-slate-600">{label}</div><div className="mt-1 text-2xl font-bold text-[#0f3d3e]">{Number(value).toLocaleString('vi-VN')}</div></div>
                ))}
              </div>
              <div aria-label="Biểu đồ lượt tra cứu theo ngày" className="flex h-36 items-end gap-1 overflow-x-auto rounded-xl border border-slate-100 bg-slate-50 p-3">
                {rows.map((row) => (
                  <div key={row.date} className="flex min-w-[22px] flex-1 flex-col items-center justify-end gap-1" title={`${row.date}: ${row.total} lượt`}>
                    <span className="text-[10px] font-semibold text-slate-600">{row.total || ''}</span>
                    <div className="w-full max-w-[34px] rounded-t bg-[#0F766E]" style={{ height: `${Math.max(3, (row.total / maxDaily) * 92)}px` }} />
                    <span className="text-[9px] text-slate-500">{row.date.slice(5)}</span>
                  </div>
                ))}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-sm">
                  <thead><tr className="border-b text-xs uppercase tracking-wide text-slate-500"><th className="py-2 pr-3">Ngày</th><th>Tổng</th><th>Web</th><th>PC</th><th>Android</th><th>Thuốc</th><th>Phác đồ</th><th>Found</th><th>Not found</th><th>Chặn</th></tr></thead>
                  <tbody>{[...rows].reverse().map((row) => <tr key={row.date} className="border-b border-slate-100"><td className="py-2 pr-3 font-medium">{row.date}</td><td>{row.total}</td><td>{row.web}</td><td>{row.pc}</td><td>{row.android}</td><td>{row.drug}</td><td>{row.protocol}</td><td>{row.found}</td><td>{row.notFound}</td><td>{row.policyBlocked}</td></tr>)}</tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
