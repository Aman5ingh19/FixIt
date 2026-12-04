import { useState, useRef, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  Sparkles,
  Send,
  Minimize2,
  X,
  Trash2,
  RefreshCw,
  AlertCircle,
  Lock,
  ImagePlus,
} from 'lucide-react';
import FixItAIMessage from './FixItAIMessage';
import FixItAITypingIndicator from './FixItAITypingIndicator';

const ROLE_UI_META = {
  CUSTOMER: {
    badge: 'Customer',
    subtitle: 'Booking, technician matching, requests & payments',
    welcome:
      'Describe a repair problem, ask about verified technicians, check your active bookings or payments, or complete a service booking right here.',
    placeholder: 'Ask about services, technicians, or booking...',
  },
  TECHNICIAN: {
    badge: 'Technician',
    subtitle: 'Available jobs, assigned work, status & profile',
    welcome:
      'Ask if new repair jobs are available, inspect your assigned work, check your ratings & skills, switch ONLINE/OFFLINE, or accept and complete jobs.',
    placeholder: 'Ask about available jobs, assigned work, or status...',
  },
  ADMIN: {
    badge: 'Admin',
    subtitle: 'Platform metrics, KYC approvals, requests & logs',
    welcome:
      'Ask for platform revenue & request KPIs, inspect pending technician KYC approvals, filter service requests, check payments, or view audit logs.',
    placeholder: 'Ask about platform stats, pending KYC, or requests...',
  },
  GUEST: {
    badge: 'Guest',
    subtitle: 'Service & technician discovery (Sign in to book)',
    welcome:
      'Ask about FixIt repair services, pricing, or verified technicians in your city. Sign in anytime to book or manage requests.',
    placeholder: 'Ask about services, pricing, or verified technicians...',
  },
};

export default function FixItAIChatWindow({
  isOpen,
  isAuthenticated,
  isCustomer,
  userRole = 'GUEST',
  messages,
  loading,
  historyLoading,
  confirmLoading,
  error,
  requiresAuth,
  suggestedPrompts,
  activePendingActionId,
  bookingDraft,
  attachments,
  uploadingImage,
  onSendMessage,
  onRetry,
  onConfirmAction,
  onCancelAction,
  onClearHistory,
  onUploadImages,
  onRemoveAttachment,
  onMinimize,
  onClose,
}) {
  const roleUi = ROLE_UI_META[userRole] || ROLE_UI_META.GUEST;
  const [input, setInput] = useState('');
  const messagesEndRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [isOpen, messages, loading]);

  if (!isOpen) return null;

  const handleSubmit = (e) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || loading) return;
    onSendMessage(trimmed);
    setInput('');
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit(e);
    }
  };

  const handleFileChange = (e) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      onUploadImages?.(files);
      e.target.value = '';
    }
  };

  return (
    <section
      aria-label="FixIt AI Assistant Chat"
      className="
        fixed bottom-4 right-4 sm:bottom-5 sm:right-5 z-[45]
        w-[calc(100vw-2rem)] sm:w-[410px] md:w-[430px]
        h-[min(80vh,620px)]
        bg-surface-50 dark:bg-[#0f1624]
        border border-surface-200 dark:border-slate-700/80
        rounded-3xl shadow-2xl
        flex flex-col overflow-hidden
        animate-scale-in
      "
    >
      {/* Header */}
      <header className="px-4 py-3 bg-gradient-to-r from-primary-800 via-primary-700 to-primary-950 text-white border-b border-primary-600/30 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-2xl bg-white/15 backdrop-blur-xs flex items-center justify-center shrink-0">
            <Sparkles className="w-4.5 h-4.5 text-amber-300" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <h2 className="text-sm font-extrabold tracking-tight text-white truncate">
                FixIt AI – Ask Anything
              </h2>
              <span className="text-[9.5px] font-bold uppercase px-1.5 py-0.5 rounded-full bg-white/20 text-white shrink-0">
                {roleUi.badge}
              </span>
            </div>
            <p className="text-[11px] text-white/90 truncate">
              {roleUi.subtitle}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isAuthenticated && messages.length > 0 && (
            <button
              type="button"
              onClick={onClearHistory}
              disabled={loading || historyLoading}
              title="Clear conversation"
              aria-label="Clear conversation"
              className="p-1.5 rounded-xl bg-white/10 text-white/90 hover:text-white hover:bg-white/20 transition-colors cursor-pointer disabled:opacity-40"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onMinimize}
            title="Minimize assistant"
            aria-label="Minimize assistant"
            className="p-1.5 rounded-xl bg-white/10 text-white/90 hover:text-white hover:bg-white/20 transition-colors cursor-pointer"
          >
            <Minimize2 className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Close assistant"
            aria-label="Close assistant"
            className="p-1.5 rounded-xl bg-white/10 text-white/90 hover:text-white hover:bg-white/20 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Active booking draft indicator */}
      {bookingDraft?.serviceName && (
        <div className="px-3.5 py-1.5 bg-primary-50 dark:bg-primary-950/40 border-b border-primary-200/70 dark:border-primary-800/70 flex items-center justify-between text-[11px] text-primary-700 dark:text-primary-300 shrink-0">
          <span className="truncate font-semibold">
            Drafting: {bookingDraft.serviceName}
            {bookingDraft.location?.city ? ` • ${bookingDraft.location.city}` : ''}
          </span>
          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-900/60 shrink-0">
            ₹{bookingDraft.basePrice || 499}
          </span>
        </div>
      )}

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto px-3.5 py-3.5 space-y-3.5">
        {historyLoading ? (
          <div className="py-10 text-center text-xs text-surface-500">
            Loading your FixIt AI conversation...
          </div>
        ) : messages.length === 0 ? (
          <div className="space-y-3 py-2">
            <div className="p-3.5 rounded-2xl bg-white dark:bg-[#1a2234] border border-surface-200 dark:border-slate-700/80 space-y-2 shadow-2xs">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-primary-600 dark:text-primary-400" />
                <p className="text-xs font-bold text-surface-900 dark:text-slate-100">
                  Hi! I am FixIt AI. How can I help today?
                </p>
              </div>
              <p className="text-[11.5px] text-surface-600 dark:text-slate-300 leading-relaxed">
                {roleUi.welcome}
              </p>
            </div>
          </div>
        ) : (
          messages.map((msg) => (
            <FixItAIMessage
              key={msg.id}
              message={msg}
              activePendingActionId={activePendingActionId}
              confirmLoading={confirmLoading}
              onConfirmAction={onConfirmAction}
              onCancelAction={onCancelAction}
              onNavigate={onMinimize}
            />
          ))
        )}

        {loading && <FixItAITypingIndicator />}

        {/* Guest Auth CTA */}
        {requiresAuth && !isAuthenticated && (
          <div className="p-3 rounded-2xl bg-amber-50 dark:bg-amber-950/35 border border-amber-200 dark:border-amber-700/80 space-y-2 animate-fade-in">
            <div className="flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-300">
              <Lock className="w-3.5 h-3.5 shrink-0" />
              <span>Sign in required for bookings &amp; account actions</span>
            </div>
            <div className="flex items-center gap-2">
              <Link
                to="/login"
                onClick={onMinimize}
                className="flex-1 text-center py-1.5 px-3 rounded-xl bg-primary-600 hover:bg-primary-700 text-white text-xs font-bold transition-colors"
              >
                Sign In
              </Link>
              <Link
                to="/register"
                onClick={onMinimize}
                className="flex-1 text-center py-1.5 px-3 rounded-xl bg-white dark:bg-[#1e293b] border border-surface-300 dark:border-slate-600 text-surface-800 dark:text-slate-100 text-xs font-bold hover:bg-surface-100 dark:hover:bg-slate-700 transition-colors"
              >
                Create Account
              </Link>
            </div>
          </div>
        )}

        {/* Error & Retry State */}
        {error && (
          <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/35 border border-rose-200 dark:border-rose-700/80 flex items-center justify-between gap-2 text-xs text-rose-700 dark:text-rose-300 animate-fade-in">
            <div className="flex items-center gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="truncate">{error}</span>
            </div>
            {onRetry && (
              <button
                type="button"
                onClick={onRetry}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-semibold text-[11px] shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Retry
              </button>
            )}
          </div>
        )}

        <div ref={messagesEndRef} />
      </div>

      {/* Suggested Prompts */}
      {suggestedPrompts?.length > 0 && !loading && (
        <div className="px-3.5 py-2.5 border-t border-surface-200/70 dark:border-slate-700/70 bg-white/80 dark:bg-[#131b2b] flex flex-wrap items-center gap-1.5 max-h-28 overflow-y-auto shrink-0">
          {suggestedPrompts.map((prompt) => (
            <button
              key={prompt}
              type="button"
              onClick={() => onSendMessage(prompt)}
              className="max-w-full px-2.5 py-1 rounded-full bg-surface-50 dark:bg-[#1e293b] hover:bg-primary-50 dark:hover:bg-primary-900/50 border border-surface-300 dark:border-slate-600 hover:border-primary-400 text-[11px] font-medium text-surface-800 dark:text-slate-100 hover:text-primary-700 dark:hover:text-primary-300 text-left leading-snug whitespace-normal break-words transition-colors cursor-pointer"
            >
              {prompt}
            </button>
          ))}
        </div>
      )}

      {/* Optional Photo Attachments Strip */}
      {attachments?.length > 0 && (
        <div className="px-3.5 py-1.5 border-t border-surface-200 dark:border-slate-700/70 bg-white dark:bg-[#131b2b] flex items-center gap-2 overflow-x-auto shrink-0">
          {attachments.map((att, idx) => (
            <div key={idx} className="relative w-10 h-10 rounded-lg overflow-hidden border border-surface-300 dark:border-slate-600 shrink-0">
              <img src={att.imageUrl} alt="Attachment" className="w-full h-full object-cover" />
              <button
                type="button"
                onClick={() => onRemoveAttachment?.(idx)}
                aria-label="Remove attachment"
                className="absolute -top-1 -right-1 w-4 h-4 rounded-full bg-rose-600 text-white text-[10px] flex items-center justify-center cursor-pointer"
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={handleSubmit}
        className="p-3 border-t border-surface-200 dark:border-slate-700/80 bg-white dark:bg-[#111827] flex items-end gap-2 shrink-0"
      >
        {isCustomer && (
          <>
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploadingImage || loading || (attachments?.length || 0) >= 5}
              title="Attach issue photo (optional)"
              aria-label="Attach issue photo"
              className="p-2.5 rounded-xl bg-surface-100 dark:bg-[#1e293b] hover:bg-surface-200 dark:hover:bg-slate-700 border border-surface-200 dark:border-slate-600 text-surface-600 dark:text-slate-200 transition-colors shrink-0 cursor-pointer disabled:opacity-40"
            >
              <ImagePlus className={`w-4 h-4 ${uploadingImage ? 'animate-pulse text-primary-600' : ''}`} />
            </button>
          </>
        )}

        <textarea
          rows={2}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={roleUi.placeholder}
          disabled={loading}
          maxLength={2000}
          className="
            flex-1 resize-none rounded-xl border border-surface-300 dark:border-slate-600
            bg-surface-50 dark:bg-[#172033] px-3 py-2
            text-xs sm:text-sm leading-snug text-surface-900 dark:text-slate-100 placeholder:text-surface-500 dark:placeholder:text-slate-400
            focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500
            max-h-28
          "
        />

        <button
          type="submit"
          disabled={!input.trim() || loading}
          aria-label="Send message"
          className="
            p-2.5 rounded-xl bg-primary-600 hover:bg-primary-700
            disabled:bg-surface-200 dark:disabled:bg-[#1e293b] disabled:text-surface-400 dark:disabled:text-slate-300
            disabled:border disabled:border-surface-300 dark:disabled:border-slate-600 disabled:cursor-not-allowed
            text-white transition-colors shrink-0 cursor-pointer shadow-xs
          "
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </section>
  );
}
