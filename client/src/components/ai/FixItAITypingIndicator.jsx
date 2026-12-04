import { Sparkles } from 'lucide-react';

export default function FixItAITypingIndicator({ label = 'FixIt AI is reasoning & checking live data...' }) {
  return (
    <div className="flex items-start gap-2.5 animate-fade-in">
      <div className="w-7 h-7 rounded-xl bg-primary-600 text-white flex items-center justify-center shrink-0 shadow-xs mt-0.5">
        <Sparkles className="w-3.5 h-3.5 animate-pulse" />
      </div>
      <div className="px-3.5 py-2.5 rounded-2xl rounded-tl-sm bg-surface-100 dark:bg-surface-200 border border-surface-200 dark:border-surface-300">
        <div className="flex items-center gap-2">
          <div className="flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-primary-500 animate-bounce" style={{ animationDelay: '0ms' }} />
            <span className="w-1.5 h-1.5 rounded-full bg-primary-500 animate-bounce" style={{ animationDelay: '150ms' }} />
            <span className="w-1.5 h-1.5 rounded-full bg-primary-500 animate-bounce" style={{ animationDelay: '300ms' }} />
          </div>
          <span className="text-[11px] font-medium text-surface-500">{label}</span>
        </div>
      </div>
    </div>
  );
}
