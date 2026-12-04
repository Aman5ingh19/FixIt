import { Sparkles, MessageCircle } from 'lucide-react';

export default function FixItAIButton({
  onClick,
  isMinimized = false,
  hasPendingConfirmation = false,
  unreadBadge = false,
  subtitle = 'Services • Technicians • Booking',
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Open FixIt AI – Ask Anything"
      className="
        fixed bottom-5 right-5 z-40
        group flex items-center gap-2.5
        px-4 py-3 sm:px-5 sm:py-3.5
        rounded-full
        bg-gradient-to-r from-primary-700 via-primary-800 to-primary-950
        hover:from-primary-600 hover:via-primary-700 hover:to-primary-900
        text-white shadow-xl hover:shadow-2xl
        border border-white/20 dark:border-primary-500/40
        transition-all duration-200 ease-out
        hover:-translate-y-0.5 active:scale-95
        cursor-pointer
      "
    >
      {/* Subtle pulse / notification dot */}
      <span className="relative flex items-center justify-center w-8 h-8 rounded-full bg-white/15 backdrop-blur-xs shrink-0">
        {isMinimized ? (
          <MessageCircle className="w-4 h-4 text-white" />
        ) : (
          <Sparkles className="w-4 h-4 text-amber-300 group-hover:rotate-12 transition-transform" />
        )}
        <span
          className={`
            absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ring-primary-700
            ${hasPendingConfirmation ? 'bg-amber-400 animate-ping' : unreadBadge ? 'bg-emerald-400 animate-pulse' : 'bg-emerald-400'}
          `}
        />
        {hasPendingConfirmation && (
          <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-amber-400" />
        )}
      </span>

      <div className="text-left leading-tight">
        <span className="block text-xs sm:text-sm font-bold tracking-tight whitespace-nowrap">
          FixIt AI – Ask Anything
        </span>
        <span className="hidden sm:block text-[10px] text-white/90 font-medium whitespace-nowrap">
          {isMinimized
            ? hasPendingConfirmation
              ? 'Action awaiting confirmation'
              : 'Resume AI chat'
            : subtitle}
        </span>
      </div>
    </button>
  );
}
