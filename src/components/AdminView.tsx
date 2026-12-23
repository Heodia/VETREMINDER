import React, { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  FileText,
  Loader2,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  auth,
  recordAdminActivity,
  signInWithGoogle,
  signOutAdmin,
  updateGlobalLegacyStats,
} from '../lib/firebase';
import { apiUrl } from '../lib/api';
import type { LookupStats } from '../types/lookup';
import { UsageStatsPanel } from './UsageStatsPanel';

interface AdminDocMeta {
  id: string;
  title: string;
  sourceType: 'pdf' | 'txt' | 'md' | 'text';
  isActive: boolean;
  chunkCount: number;
  charCount: number;
  createdAt: string;
  updatedAt: string;
}

interface AdminDocDetail extends AdminDocMeta {
  content: string;
}

interface KnowledgeSummary {
  totalDocuments: number;
  activeDocuments: number;
  totalChunks: number;
  totalChars: number;
  indexing: boolean;
}

interface AdminViewProps {
  lookupStats: LookupStats | null;
  firestoreStats: LookupStats | null;
  onStatsChange: (nextStats: LookupStats, source?: 'global' | 'local') => void;
}

function formatDateTime(iso: string): string {
  try {
    const d = new Date(iso);
    return new Intl.DateTimeFormat('vi-VN', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  } catch {
    return iso;
  }
}

function formatSourceType(type: AdminDocMeta['sourceType']): string {
  switch (type) {
    case 'pdf':
      return 'PDF';
    case 'txt':
      return 'TXT';
    case 'md':
      return 'Markdown';
    default:
      return 'Văn bản';
  }
}

export function AdminView({
  lookupStats: sharedLookupStats,
  firestoreStats,
  onStatsChange,
}: AdminViewProps) {
  const [authReady, setAuthReady] = useState(false);
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(null);
  const [accessDeniedMessage, setAccessDeniedMessage] = useState<string | null>(null);
  const [loadingDashboard, setLoadingDashboard] = useState(false);

  const [localLookupStats, setLocalLookupStats] = useState<LookupStats | null>(null);
  const [legacyDrugInput, setLegacyDrugInput] = useState('0');
  const [legacyProtocolInput, setLegacyProtocolInput] = useState('0');
  const [legacyOtherInput, setLegacyOtherInput] = useState('0');
  const [savingLegacy, setSavingLegacy] = useState(false);
  const [showLegacyEditor, setShowLegacyEditor] = useState(false);
  const autoSyncedLegacyRef = useRef(false);

  const [summary, setSummary] = useState<KnowledgeSummary | null>(null);
  const [documents, setDocuments] = useState<AdminDocMeta[]>([]);
  const [searchTerm, setSearchTerm] = useState('');

  // Create form state
  const [activeTab, setActiveTab] = useState<'list' | 'add'>('list');
  const [inputMode, setInputMode] = useState<'file' | 'text'>('file');
  const [newTitle, setNewTitle] = useState('');
  const [newContent, setNewContent] = useState('');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Edit modal state
  const [editingDoc, setEditingDoc] = useState<AdminDocDetail | null>(null);
  const [loadingEditId, setLoadingEditId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editContent, setEditContent] = useState('');
  const [editFile, setEditFile] = useState<File | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Delete confirmation & status feedback
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [busyDocId, setBusyDocId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null
  );

  const getBearerHeaders = useCallback(async (user: User): Promise<HeadersInit> => {
    const token = await user.getIdToken();
    return {
      Authorization: `Bearer ${token}`,
    };
  }, []);

  const displayedLookupStats = sharedLookupStats ?? localLookupStats;

  useEffect(() => {
    if (!displayedLookupStats || showLegacyEditor) return;
    setLegacyDrugInput(String(displayedLookupStats.legacyDrugLookups));
    setLegacyProtocolInput(String(displayedLookupStats.legacyProtocolLookups));
    setLegacyOtherInput(String(displayedLookupStats.legacyOtherLookups));
  }, [displayedLookupStats, showLegacyEditor]);

  const applyStatsUpdate = useCallback(
    (nextStats: LookupStats, source: 'global' | 'local' = 'local') => {
      setLocalLookupStats(nextStats);
      if (source === 'global') {
        setLegacyDrugInput(String(nextStats.legacyDrugLookups));
        setLegacyProtocolInput(String(nextStats.legacyProtocolLookups));
        setLegacyOtherInput(String(nextStats.legacyOtherLookups));
      }
      onStatsChange(nextStats, source);
    },
    [onStatsChange]
  );

  const fetchAdminData = useCallback(
    async (user: User) => {
      setLoadingDashboard(true);
      setAccessDeniedMessage(null);
      setAuthError(null);

      try {
        const headers = await getBearerHeaders(user);
        const meRes = await fetch(apiUrl('/api/admin/me'), { headers });
        const meData = (await meRes.json()) as {
          admin?: { email: string; name: string; uid: string };
          totalLookups?: number;
          stats?: LookupStats;
          summary?: KnowledgeSummary;
          error?: string;
        };

        if (meRes.status === 403 || meRes.status === 401) {
          setVerifiedEmail(null);
          setAccessDeniedMessage(
            meData.error || 'Tài khoản này không có quyền truy cập khu vực quản trị.'
          );
          return;
        }

        if (!meRes.ok || !meData.admin) {
          setAuthError(meData.error || 'Không thể xác thực quyền quản trị.');
          return;
        }

        setVerifiedEmail(meData.admin.email);
        if (meData.stats) {
          applyStatsUpdate(meData.stats);
        }
        if (meData.summary) {
          setSummary(meData.summary);
        }

        const docsRes = await fetch(apiUrl('/api/admin/documents'), { headers });
        if (docsRes.ok) {
          const docsData = (await docsRes.json()) as {
            documents: AdminDocMeta[];
            totalLookups: number;
            stats?: LookupStats;
            summary: KnowledgeSummary;
          };
          setDocuments(docsData.documents);
          if (docsData.stats) {
            applyStatsUpdate(docsData.stats);
          }
          setSummary(docsData.summary);
        }
      } catch {
        setAuthError('Không thể kết nối máy chủ để xác thực quản trị.');
      } finally {
        setLoadingDashboard(false);
      }
    },
    [applyStatsUpdate, getBearerHeaders]
  );

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setFirebaseUser(user);
      setAuthReady(true);
      if (user) {
        void fetchAdminData(user);
      } else {
        setVerifiedEmail(null);
        setAccessDeniedMessage(null);
        setDocuments([]);
      }
    });
    return unsubscribe;
  }, [fetchAdminData]);

  useEffect(() => {
    if (
      !verifiedEmail ||
      !firestoreStats ||
      firestoreStats.legacyLookups > 0 ||
      !localLookupStats ||
      localLookupStats.legacyLookups <= 0 ||
      autoSyncedLegacyRef.current
    ) {
      return;
    }

    autoSyncedLegacyRef.current = true;
    void updateGlobalLegacyStats(
      {
        legacyDrugLookups: localLookupStats.legacyDrugLookups,
        legacyProtocolLookups: localLookupStats.legacyProtocolLookups,
        legacyOtherLookups: localLookupStats.legacyOtherLookups,
      },
      firestoreStats
    )
      .then((synced) => {
        applyStatsUpdate(synced, 'global');
      })
      .catch(() => {
        autoSyncedLegacyRef.current = false;
      });
  }, [verifiedEmail, firestoreStats, localLookupStats, applyStatsUpdate]);

  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    setAuthError(null);
    setAccessDeniedMessage(null);
    try {
      await signInWithGoogle();
    } catch (err) {
      const message =
        err instanceof Error && err.message.includes('popup-closed-by-user')
          ? 'Bạn đã đóng cửa sổ đăng nhập.'
          : 'Đăng nhập Google không thành công. Vui lòng thử lại.';
      setAuthError(message);
    } finally {
      setAuthLoading(false);
    }
  };

  const handleSignOut = async () => {
    await signOutAdmin();
    setVerifiedEmail(null);
    setAccessDeniedMessage(null);
    setDocuments([]);
    setFeedback(null);
  };

  const handleSaveLegacyStats = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;

    const legacyDrug = Number(legacyDrugInput || '0');
    const legacyProtocol = Number(legacyProtocolInput || '0');
    const legacyOther = Number(legacyOtherInput || '0');

    if (
      !Number.isInteger(legacyDrug) ||
      legacyDrug < 0 ||
      !Number.isInteger(legacyProtocol) ||
      legacyProtocol < 0 ||
      !Number.isInteger(legacyOther) ||
      legacyOther < 0
    ) {
      setFeedback({
        type: 'error',
        message: 'Số lượt tra cứu phiên bản cũ phải là số nguyên không âm.',
      });
      return;
    }

    setSavingLegacy(true);
    setFeedback(null);
    try {
      const headers = await getBearerHeaders(firebaseUser);
      const res = await fetch(apiUrl('/api/admin/stats/legacy'), {
        method: 'PUT',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          legacyDrugLookups: legacyDrug,
          legacyProtocolLookups: legacyProtocol,
          legacyOtherLookups: legacyOther,
        }),
      });
      const data = (await res.json()) as { stats?: LookupStats; error?: string };
      if (!res.ok || !data.stats) {
        setFeedback({
          type: 'error',
          message: data.error || 'Không thể cập nhật bộ đếm phiên bản cũ.',
        });
        return;
      }

      autoSyncedLegacyRef.current = true;
      onStatsChange(data.stats, 'local');

      const globalStats = await updateGlobalLegacyStats(
        {
          legacyDrugLookups: legacyDrug,
          legacyProtocolLookups: legacyProtocol,
          legacyOtherLookups: legacyOther,
        },
        firestoreStats ?? displayedLookupStats
      );

      applyStatsUpdate(globalStats, 'global');
      setShowLegacyEditor(false);
      setFeedback({
        type: 'success',
        message: `Đã cập nhật bộ đếm tổng hợp (${new Intl.NumberFormat('vi-VN').format(globalStats.totalLookups)} lượt kể cả phiên bản cũ).`,
      });
    } catch {
      setFeedback({ type: 'error', message: 'Lỗi kết nối hoặc phân quyền khi lưu bộ đếm phiên bản cũ.' });
    } finally {
      setSavingLegacy(false);
    }
  };

  const handleCreateDocument = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) return;

    setFeedback(null);

    if (inputMode === 'file' && !selectedFile) {
      setFeedback({ type: 'error', message: 'Vui lòng chọn tệp PDF, TXT hoặc Markdown để tải lên.' });
      return;
    }

    if (inputMode === 'text') {
      if (!newTitle.trim()) {
        setFeedback({ type: 'error', message: 'Vui lòng nhập tiêu đề tài liệu.' });
        return;
      }
      if (newContent.trim().length < 10) {
        setFeedback({ type: 'error', message: 'Nội dung văn bản cần có ít nhất 10 ký tự.' });
        return;
      }
    }

    setSubmitting(true);
    try {
      const headers = await getBearerHeaders(firebaseUser);
      let res: Response;

      if (inputMode === 'file' && selectedFile) {
        const formData = new FormData();
        formData.append('file', selectedFile);
        if (newTitle.trim()) {
          formData.append('title', newTitle.trim());
        }
        res = await fetch(apiUrl('/api/admin/documents'), {
          method: 'POST',
          headers,
          body: formData,
        });
      } else {
        res = await fetch(apiUrl('/api/admin/documents'), {
          method: 'POST',
          headers: {
            ...headers,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            title: newTitle.trim(),
            content: newContent.trim(),
          }),
        });
      }

      const data = (await res.json()) as {
        document?: AdminDocMeta;
        summary?: KnowledgeSummary;
        error?: string;
      };

      if (!res.ok || !data.document) {
        setFeedback({
          type: 'error',
          message: data.error || 'Không thể thêm tài liệu mới.',
        });
        return;
      }

      setDocuments((prev) => [data.document!, ...prev]);
      if (data.summary) {
        setSummary(data.summary);
      }

      void recordAdminActivity(
        'document_added',
        `Thêm tài liệu mới (${formatSourceType(data.document.sourceType)})`,
        data.summary?.activeDocuments ?? documents.length + 1
      );

      setNewTitle('');
      setNewContent('');
      setSelectedFile(null);
      setActiveTab('list');
      setFeedback({
        type: 'success',
        message: 'Đã cập nhật tài liệu mới vào kho dữ liệu. Nội dung mới được áp dụng ngay cho các lượt tra cứu tiếp theo.',
      });
    } catch {
      setFeedback({ type: 'error', message: 'Lỗi kết nối khi tải tài liệu lên máy chủ.' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenEdit = async (docId: string) => {
    if (!firebaseUser) return;
    setLoadingEditId(docId);
    setFeedback(null);
    try {
      const headers = await getBearerHeaders(firebaseUser);
      const res = await fetch(apiUrl(`/api/admin/documents/${encodeURIComponent(docId)}`), { headers });
      const data = (await res.json()) as { document?: AdminDocDetail; error?: string };
      if (!res.ok || !data.document) {
        setFeedback({ type: 'error', message: data.error || 'Không thể mở nội dung tài liệu.' });
        return;
      }
      setEditingDoc(data.document);
      setEditTitle(data.document.title);
      setEditContent(data.document.content);
      setEditFile(null);
    } catch {
      setFeedback({ type: 'error', message: 'Không thể tải nội dung tài liệu.' });
    } finally {
      setLoadingEditId(null);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser || !editingDoc) return;

    setSavingEdit(true);
    setFeedback(null);
    try {
      const headers = await getBearerHeaders(firebaseUser);
      let res: Response;

      if (editFile) {
        const formData = new FormData();
        formData.append('file', editFile);
        if (editTitle.trim()) formData.append('title', editTitle.trim());
        res = await fetch(apiUrl(`/api/admin/documents/${encodeURIComponent(editingDoc.id)}`), {
          method: 'PUT',
          headers,
          body: formData,
        });
      } else {
        res = await fetch(apiUrl(`/api/admin/documents/${encodeURIComponent(editingDoc.id)}`), {
          method: 'PUT',
          headers: {
            ...headers,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            title: editTitle.trim(),
            content: editContent.trim(),
          }),
        });
      }

      const data = (await res.json()) as {
        document?: AdminDocMeta;
        summary?: KnowledgeSummary;
        error?: string;
      };

      if (!res.ok || !data.document) {
        setFeedback({ type: 'error', message: data.error || 'Không thể lưu thay đổi.' });
        return;
      }

      setDocuments((prev) => prev.map((d) => (d.id === data.document!.id ? data.document! : d)));
      if (data.summary) setSummary(data.summary);

      void recordAdminActivity(
        'document_updated',
        `Cập nhật nội dung tài liệu (${data.document.chunkCount} đoạn)`,
        data.summary?.activeDocuments ?? documents.length
      );

      setEditingDoc(null);
      setFeedback({
        type: 'success',
        message: 'Đã lưu thay đổi và tái lập chỉ mục thành công.',
      });
    } catch {
      setFeedback({ type: 'error', message: 'Lỗi kết nối khi cập nhật tài liệu.' });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleToggleActive = async (docMeta: AdminDocMeta) => {
    if (!firebaseUser) return;
    setBusyDocId(docMeta.id);
    setFeedback(null);
    try {
      const headers = await getBearerHeaders(firebaseUser);
      const res = await fetch(
        apiUrl(`/api/admin/documents/${encodeURIComponent(docMeta.id)}/toggle`),
        {
          method: 'PATCH',
          headers,
        }
      );
      const data = (await res.json()) as {
        document?: AdminDocMeta;
        summary?: KnowledgeSummary;
        error?: string;
      };
      if (!res.ok || !data.document) {
        setFeedback({ type: 'error', message: data.error || 'Không thể đổi trạng thái tài liệu.' });
        return;
      }
      setDocuments((prev) => prev.map((d) => (d.id === data.document!.id ? data.document! : d)));
      if (data.summary) setSummary(data.summary);

      void recordAdminActivity(
        'document_toggled',
        data.document.isActive ? 'Kích hoạt lại tài liệu trong kho' : 'Tạm ẩn tài liệu khỏi kho tra cứu',
        data.summary?.activeDocuments ?? 0
      );
    } catch {
      setFeedback({ type: 'error', message: 'Lỗi kết nối khi cập nhật trạng thái.' });
    } finally {
      setBusyDocId(null);
    }
  };

  const handleDeleteDocument = async (docId: string) => {
    if (!firebaseUser) return;
    setBusyDocId(docId);
    setFeedback(null);
    try {
      const headers = await getBearerHeaders(firebaseUser);
      const res = await fetch(apiUrl(`/api/admin/documents/${encodeURIComponent(docId)}`), {
        method: 'DELETE',
        headers,
      });
      const data = (await res.json()) as {
        deleted?: boolean;
        summary?: KnowledgeSummary;
        error?: string;
      };
      if (!res.ok || !data.deleted) {
        setFeedback({ type: 'error', message: data.error || 'Không thể xóa tài liệu.' });
        return;
      }
      setDocuments((prev) => prev.filter((d) => d.id !== docId));
      if (data.summary) setSummary(data.summary);
      setConfirmDeleteId(null);

      void recordAdminActivity(
        'document_deleted',
        'Xóa một tài liệu khỏi kho dữ liệu',
        data.summary?.activeDocuments ?? 0
      );

      setFeedback({
        type: 'success',
        message: 'Đã xóa tài liệu khỏi kho dữ liệu tra cứu.',
      });
    } catch {
      setFeedback({ type: 'error', message: 'Lỗi kết nối khi xóa tài liệu.' });
    } finally {
      setBusyDocId(null);
    }
  };

  if (!authReady || (firebaseUser && loadingDashboard && !verifiedEmail && !accessDeniedMessage)) {
    return (
      <div className="max-w-5xl mx-auto px-2 sm:px-6 py-16 pb-28 md:pb-16 flex flex-col items-center justify-center">
        <Loader2 className="w-6 h-6 text-[#0F766E] animate-spin" />
        <p className="mt-3 text-sm text-slate-600">Đang kiểm tra phiên đăng nhập quản trị…</p>
      </div>
    );
  }

  // Gate 1: Not signed in
  if (!firebaseUser) {
    return (
      <div className="max-w-md mx-auto px-1 sm:px-6 py-10 sm:py-20 pb-28 md:pb-20">
        <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8">
          <div className="flex items-center gap-2.5 text-[#0F766E]">
            <ShieldCheck className="w-5 h-5" aria-hidden="true" />
            <span className="text-xs font-semibold tracking-wide">Khu vực quản trị</span>
          </div>
          <h1 className="mt-3 text-xl sm:text-2xl font-bold text-slate-900">Đăng nhập quản trị viên</h1>
          <p className="mt-2 text-sm text-slate-600 leading-relaxed">
            Vui lòng đăng nhập bằng tài khoản Google đã được cấp quyền quản trị để cập nhật kho tài liệu và theo dõi tổng lượt tra cứu.
          </p>

          {authError && (
            <div
              role="alert"
              className="mt-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{authError}</span>
            </div>
          )}

          <button
            type="button"
            disabled={authLoading}
            onClick={() => void handleGoogleSignIn()}
            className="mt-6 w-full inline-flex items-center justify-center gap-2.5 min-h-[48px] px-5 py-2.5 rounded-xl sm:rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#115E59] disabled:opacity-70 transition-colors cursor-pointer"
          >
            {authLoading ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                <span>Đang đăng nhập…</span>
              </>
            ) : (
              <span>Đăng nhập bằng Google</span>
            )}
          </button>
        </div>
      </div>
    );
  }

  // Gate 2: Signed in, but server rejected admin privileges
  if (accessDeniedMessage || !verifiedEmail) {
    return (
      <div className="max-w-md mx-auto px-1 sm:px-6 py-10 sm:py-20 pb-28 md:pb-20">
        <div className="bg-white border border-red-200 rounded-xl p-6 sm:p-8">
          <div className="flex items-center gap-2 text-red-700">
            <AlertCircle className="w-5 h-5" aria-hidden="true" />
            <span className="text-sm font-semibold">Không có quyền quản trị</span>
          </div>
          <p className="mt-3 text-sm text-slate-700 leading-relaxed">
            {accessDeniedMessage || authError || 'Tài khoản này không được phép truy cập khu vực quản trị.'}
          </p>
          <p className="mt-2 text-xs text-slate-500 break-words">
            Đang đăng nhập: <span className="font-medium text-slate-700">{firebaseUser.email}</span>
          </p>

          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="mt-6 w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-4 py-2.5 rounded-xl sm:rounded-lg border border-slate-300 text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors cursor-pointer"
          >
            <LogOut className="w-4 h-4" aria-hidden="true" />
            <span>Đăng xuất để đổi tài khoản</span>
          </button>
        </div>
      </div>
    );
  }

  const filteredDocs = documents.filter((docMeta) =>
    docMeta.title.toLowerCase().includes(searchTerm.trim().toLowerCase())
  );

  return (
    <div className="max-w-5xl mx-auto px-0 sm:px-6 py-4 sm:py-10 pb-[calc(6.5rem+env(safe-area-inset-bottom))] md:pb-14">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Quản trị kho tài liệu
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Quản trị viên: <span className="font-medium text-slate-800">{verifiedEmail}</span>
          </p>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <button
            type="button"
            onClick={() => void fetchAdminData(firebaseUser)}
            disabled={loadingDashboard}
            className="inline-flex items-center gap-2 min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loadingDashboard ? 'animate-spin' : ''}`} />
            <span>Làm mới</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="inline-flex items-center gap-2 min-h-[40px] px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-sm font-medium text-slate-700 hover:text-red-700 hover:border-red-200 transition-colors whitespace-nowrap cursor-pointer"
          >
            <LogOut className="w-4 h-4" />
            <span>Đăng xuất</span>
          </button>
        </div>
      </div>

      <div className="mt-6"><UsageStatsPanel /></div>

      {/* Metrics Grid */}
      <section
        className="mt-6 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
        aria-label="Thống kê hệ thống"
      >
        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Tổng hợp tất cả lượt tra cứu</p>
          <p className="mt-2 font-mono tabular-nums text-3xl font-semibold text-slate-900">
            {new Intl.NumberFormat('vi-VN').format(displayedLookupStats?.totalLookups ?? 0)}
          </p>
          <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
            Hiện tại: {new Intl.NumberFormat('vi-VN').format(displayedLookupStats?.currentTotalLookups ?? 0)} · Bản cũ:{' '}
            {new Intl.NumberFormat('vi-VN').format(displayedLookupStats?.legacyLookups ?? 0)}
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-medium text-slate-500">Tra cứu từng loại</p>
            <button
              type="button"
              onClick={() => setShowLegacyEditor((prev) => !prev)}
              className="text-[11px] font-semibold text-[#0F766E] hover:underline cursor-pointer"
            >
              {showLegacyEditor ? 'Đóng' : 'Cộng gộp bản cũ'}
            </button>
          </div>
          <div className="mt-2.5 space-y-1.5 text-sm">
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-slate-600">Thuốc &amp; liều</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {new Intl.NumberFormat('vi-VN').format(displayedLookupStats?.drugLookups ?? 0)}
              </span>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <span className="text-slate-600">Phác đồ</span>
              <span className="font-mono tabular-nums font-semibold text-slate-900">
                {new Intl.NumberFormat('vi-VN').format(displayedLookupStats?.protocolLookups ?? 0)}
              </span>
            </div>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Tài liệu đang áp dụng</p>
          <p className="mt-2 font-mono tabular-nums text-3xl font-semibold text-slate-900">
            {summary ? `${summary.activeDocuments} / ${summary.totalDocuments}` : '0 / 0'}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">Lưu trữ riêng hoàn toàn phía máy chủ</p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-5">
          <p className="text-xs font-medium text-slate-500">Đoạn nội dung đã lập chỉ mục</p>
          <p className="mt-2 font-mono tabular-nums text-3xl font-semibold text-slate-900">
            {summary ? new Intl.NumberFormat('vi-VN').format(summary.totalChunks) : '0'}
          </p>
          <p className="mt-1.5 text-xs text-slate-500">
            {summary?.indexing
              ? 'Đang hoàn tất lập chỉ mục tài liệu nền…'
              : 'Áp dụng ngay cho các lượt tra cứu mới'}
          </p>
        </div>
      </section>

      {showLegacyEditor && (
        <section
          aria-label="Hiệu chỉnh lượt tra cứu từ phiên bản cũ"
          className="mt-4 bg-white border border-slate-200 rounded-xl p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Cộng gộp số lượt tra cứu từ phiên bản cũ
              </h2>
              <p className="mt-0.5 text-xs text-slate-500">
                Hệ thống sẽ tự động cộng số lượt từ phiên bản cũ vào tổng hợp chung và từng loại tra cứu.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowLegacyEditor(false)}
              className="text-xs text-slate-500 hover:text-slate-800 cursor-pointer"
            >
              Đóng
            </button>
          </div>

          <form onSubmit={handleSaveLegacyStats} className="mt-4 grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div>
              <label htmlFor="legacy-drug" className="block text-xs font-medium text-slate-700">
                Tra thuốc (bản cũ)
              </label>
              <input
                id="legacy-drug"
                type="number"
                min={0}
                step={1}
                value={legacyDrugInput}
                onChange={(e) => setLegacyDrugInput(e.target.value)}
                className="mt-1 w-full min-h-[40px] px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F766E]"
              />
            </div>

            <div>
              <label htmlFor="legacy-protocol" className="block text-xs font-medium text-slate-700">
                Tra phác đồ (bản cũ)
              </label>
              <input
                id="legacy-protocol"
                type="number"
                min={0}
                step={1}
                value={legacyProtocolInput}
                onChange={(e) => setLegacyProtocolInput(e.target.value)}
                className="mt-1 w-full min-h-[40px] px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F766E]"
              />
            </div>

            <div>
              <label htmlFor="legacy-other" className="block text-xs font-medium text-slate-700">
                Tổng cũ (chưa tách loại)
              </label>
              <input
                id="legacy-other"
                type="number"
                min={0}
                step={1}
                value={legacyOtherInput}
                onChange={(e) => setLegacyOtherInput(e.target.value)}
                className="mt-1 w-full min-h-[40px] px-3 py-1.5 text-sm font-mono tabular-nums border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F766E]"
              />
            </div>

            <button
              type="submit"
              disabled={savingLegacy}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#115E59] disabled:opacity-70 cursor-pointer whitespace-nowrap"
            >
              {savingLegacy ? 'Đang lưu…' : 'Lưu bộ đếm cũ'}
            </button>
          </form>
        </section>
      )}

      {/* Status Notification */}
      {feedback && (
        <div
          role={feedback.type === 'error' ? 'alert' : 'status'}
          className={`mt-6 p-4 rounded-xl border flex items-start justify-between gap-3 text-sm ${
            feedback.type === 'success'
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
              : 'bg-red-50/70 border-red-200 text-red-900'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-4 h-4 text-red-700 shrink-0 mt-0.5" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Đóng thông báo"
            className="text-slate-500 hover:text-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Segmented Control: List vs Add */}
      <div className="mt-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="inline-flex items-center p-1 bg-slate-100 rounded-lg self-start">
          <button
            type="button"
            onClick={() => setActiveTab('list')}
            className={`px-4 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'list'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Kho tài liệu ({documents.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('add')}
            className={`inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'add'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Plus className="w-4 h-4" />
            <span>Thêm tài liệu</span>
          </button>
        </div>

        {activeTab === 'list' && (
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Lọc theo tiêu đề tài liệu..."
            className="w-full sm:w-72 min-h-[40px] px-3.5 py-2 text-sm bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-[#0F766E]"
          />
        )}
      </div>

      {/* Add Document Panel */}
      {activeTab === 'add' && (
        <section className="mt-6 bg-white border border-slate-200 rounded-xl p-6 sm:p-7">
          <h2 className="text-lg font-semibold text-slate-900">Bổ sung tài liệu vào kho tra cứu</h2>
          <p className="mt-1 text-sm text-slate-600">
            Nội dung tải lên chỉ được xử lý trên máy chủ để trả lời câu hỏi, không bao giờ hiển thị tên tệp hay cho phép tải xuống ở trang tra cứu.
          </p>

          <div className="mt-5 inline-flex items-center p-1 bg-slate-100 rounded-lg">
            <button
              type="button"
              onClick={() => setInputMode('file')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                inputMode === 'file' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Tải tệp (PDF, TXT, MD)
            </button>
            <button
              type="button"
              onClick={() => setInputMode('text')}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                inputMode === 'text' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'
              }`}
            >
              Nhập văn bản trực tiếp
            </button>
          </div>

          <form onSubmit={handleCreateDocument} className="mt-5 space-y-5">
            <div>
              <label htmlFor="doc-title" className="block text-sm font-medium text-slate-800">
                Tiêu đề quản lý nội bộ {inputMode === 'file' ? '(tùy chọn)' : '(bắt buộc)'}
              </label>
              <input
                id="doc-title"
                type="text"
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                maxLength={160}
                placeholder="Ví dụ: Quy định vận hành 2026 hoặc Tài liệu chuyên môn 05"
                className="mt-1.5 w-full min-h-[42px] px-3.5 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F766E]"
              />
            </div>

            {inputMode === 'file' ? (
              <div>
                <label htmlFor="doc-file" className="block text-sm font-medium text-slate-800">
                  Chọn tệp tài liệu (tối đa 35 MB)
                </label>
                <div className="mt-1.5 border border-dashed border-slate-300 rounded-xl p-6 text-center bg-slate-50/50">
                  <Upload className="w-6 h-6 text-slate-400 mx-auto" />
                  <p className="mt-2 text-sm text-slate-700">
                    {selectedFile ? (
                      <span className="font-medium text-[#0F766E]">
                        Đã chọn: {selectedFile.name} ({(selectedFile.size / 1024).toFixed(1)} KB)
                      </span>
                    ) : (
                      'Chọn tệp định dạng .pdf, .txt hoặc .md từ thiết bị'
                    )}
                  </p>
                  <label
                    htmlFor="doc-file"
                    className="mt-3 inline-flex items-center justify-center min-h-[40px] px-4 py-2 rounded-lg border border-slate-300 bg-white text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    Chọn tệp
                  </label>
                  <input
                    id="doc-file"
                    type="file"
                    accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
                    onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                    className="sr-only"
                  />
                </div>
              </div>
            ) : (
              <div>
                <label htmlFor="doc-content" className="block text-sm font-medium text-slate-800">
                  Nội dung tài liệu
                </label>
                <textarea
                  id="doc-content"
                  rows={10}
                  value={newContent}
                  onChange={(e) => setNewContent(e.target.value)}
                  placeholder="Dán hoặc nhập đầy đủ thông tin, số liệu, định mức, ngày tháng và đơn vị tính..."
                  className="mt-1.5 w-full p-3.5 text-sm leading-relaxed bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
              </div>
            )}

            <div className="flex items-center justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setActiveTab('list')}
                className="min-h-[42px] px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="inline-flex items-center gap-2 min-h-[42px] px-5 py-2 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#115E59] disabled:opacity-70 transition-colors cursor-pointer"
              >
                {submitting ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Đang xử lý & lập chỉ mục…</span>
                  </>
                ) : (
                  <span>Lưu vào kho dữ liệu</span>
                )}
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Documents List */}
      {activeTab === 'list' && (
        <section className="mt-6 bg-white border border-slate-200 rounded-xl overflow-hidden">
          {filteredDocs.length === 0 ? (
            <div className="p-10 text-center">
              <FileText className="w-7 h-7 text-slate-400 mx-auto" />
              <p className="mt-3 text-sm font-medium text-slate-900">
                {documents.length === 0
                  ? 'Kho tài liệu hiện chưa có mục nào'
                  : 'Không có tài liệu phù hợp với từ khóa lọc'}
              </p>
              <p className="mt-1 text-xs text-slate-500">
                {documents.length === 0
                  ? 'Nhấn "Thêm tài liệu" để tải lên tệp PDF, TXT, Markdown hoặc nhập văn bản trực tiếp.'
                  : 'Thử xóa từ khóa lọc để xem toàn bộ kho tài liệu.'}
              </p>
              {documents.length === 0 && (
                <button
                  type="button"
                  onClick={() => setActiveTab('add')}
                  className="mt-4 inline-flex items-center gap-1.5 min-h-[40px] px-4 py-2 rounded-lg bg-[#0F766E] text-white text-sm font-medium hover:bg-[#115E59] transition-colors cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  <span>Thêm tài liệu đầu tiên</span>
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">Tiêu đề quản lý</th>
                    <th className="py-3 px-4">Định dạng</th>
                    <th className="py-3 px-4 text-right">Đoạn</th>
                    <th className="py-3 px-4 text-right">Ký tự</th>
                    <th className="py-3 px-4">Trạng thái</th>
                    <th className="py-3 px-4">Cập nhật</th>
                    <th className="py-3 px-4 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-sm">
                  {filteredDocs.map((docMeta) => {
                    const isBusy = busyDocId === docMeta.id || loadingEditId === docMeta.id;
                    return (
                      <tr key={docMeta.id} className="hover:bg-slate-50/70 transition-colors">
                        <td className="py-3.5 px-4 font-medium text-slate-900 max-w-xs truncate">
                          {docMeta.title}
                        </td>
                        <td className="py-3.5 px-4 text-slate-600 whitespace-nowrap">
                          {formatSourceType(docMeta.sourceType)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {new Intl.NumberFormat('vi-VN').format(docMeta.chunkCount)}
                        </td>
                        <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                          {new Intl.NumberFormat('vi-VN').format(docMeta.charCount)}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span
                            className={`text-xs font-medium ${
                              docMeta.isActive ? 'text-[#15803D]' : 'text-slate-500'
                            }`}
                          >
                            {docMeta.isActive ? 'Đang áp dụng' : 'Tạm ẩn'}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 font-mono tabular-nums text-xs text-slate-500 whitespace-nowrap">
                          {formatDateTime(docMeta.updatedAt)}
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          {confirmDeleteId === docMeta.id ? (
                            <div className="inline-flex items-center gap-2">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleDeleteDocument(docMeta.id)}
                                className="px-2.5 py-1 rounded bg-red-600 text-white text-xs font-medium hover:bg-red-700 cursor-pointer"
                              >
                                Xác nhận xóa
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2.5 py-1 rounded border border-slate-200 text-xs text-slate-600 hover:bg-slate-100 cursor-pointer"
                              >
                                Hủy
                              </button>
                            </div>
                          ) : (
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleOpenEdit(docMeta.id)}
                                title="Chỉnh sửa nội dung"
                                className="p-2 rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                              >
                                <Pencil className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleActive(docMeta)}
                                title={docMeta.isActive ? 'Tạm ẩn khỏi tra cứu' : 'Kích hoạt lại'}
                                className="p-2 rounded-md text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors cursor-pointer"
                              >
                                {docMeta.isActive ? (
                                  <EyeOff className="w-4 h-4" />
                                ) : (
                                  <Eye className="w-4 h-4" />
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => setConfirmDeleteId(docMeta.id)}
                                title="Xóa tài liệu"
                                className="p-2 rounded-md text-slate-600 hover:text-red-700 hover:bg-red-50 transition-colors cursor-pointer"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* Edit Modal */}
      {editingDoc && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-doc-heading"
        >
          <div className="bg-white border border-slate-200 rounded-xl w-full max-w-2xl max-h-[90vh] flex flex-col">
            <div className="flex items-center justify-between px-5 sm:px-6 py-4 border-b border-slate-200">
              <h2 id="edit-doc-heading" className="text-lg font-semibold text-slate-900">
                Cập nhật tài liệu
              </h2>
              <button
                type="button"
                onClick={() => setEditingDoc(null)}
                aria-label="Đóng"
                className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center text-slate-400 hover:text-slate-700 rounded-md cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="p-5 sm:p-6 space-y-4 overflow-y-auto">
              <div>
                <label htmlFor="edit-title" className="block text-sm font-medium text-slate-800">
                  Tiêu đề quản lý nội bộ
                </label>
                <input
                  id="edit-title"
                  type="text"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  maxLength={160}
                  required
                  className="mt-1.5 w-full min-h-[44px] px-3.5 py-2 text-base sm:text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F766E]"
                />
              </div>

              <div>
                <label htmlFor="edit-file" className="block text-sm font-medium text-slate-800">
                  Thay thế bằng tệp mới (tùy chọn: PDF, TXT, MD)
                </label>
                <input
                  id="edit-file"
                  type="file"
                  accept=".pdf,.txt,.md,application/pdf,text/plain,text/markdown"
                  onChange={(e) => setEditFile(e.target.files?.[0] ?? null)}
                  className="mt-1.5 block w-full text-sm text-slate-600 file:mr-3 file:py-2 file:px-3.5 file:rounded-lg file:border file:border-slate-300 file:bg-white file:text-sm file:font-medium file:text-slate-700 hover:file:bg-slate-50"
                />
              </div>

              {!editFile && (
                <div>
                  <label htmlFor="edit-content" className="block text-sm font-medium text-slate-800">
                    Nội dung văn bản (áp dụng ngay sau khi lưu)
                  </label>
                  <textarea
                    id="edit-content"
                    rows={12}
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value)}
                    required
                    className="mt-1.5 w-full p-3.5 text-base sm:text-sm leading-relaxed border border-slate-300 rounded-lg focus:outline-none focus:border-[#0F766E] font-sans"
                  />
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setEditingDoc(null)}
                  className="min-h-[44px] px-4 py-2 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="inline-flex items-center gap-2 min-h-[44px] px-5 py-2 rounded-lg bg-[#0F766E] text-white text-sm font-semibold hover:bg-[#115E59] disabled:opacity-70 cursor-pointer"
                >
                  {savingEdit ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Đang lưu…</span>
                    </>
                  ) : (
                    <span>Lưu và áp dụng</span>
                  )}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
