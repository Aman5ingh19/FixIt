import { Link } from 'react-router-dom';
import { Sparkles, User, ExternalLink } from 'lucide-react';
import { format } from 'date-fns';
import FixItAIToolStatus from './FixItAIToolStatus';
import FixItAIConfirmationCard from './FixItAIConfirmationCard';

const INTERNAL_ROUTE_PREFIXES = ['/customer/', '/technician/', '/admin/'];

function isInternalAppRoute(value) {
  return (
    value === '/login' ||
    value === '/register' ||
    INTERNAL_ROUTE_PREFIXES.some((prefix) => value.startsWith(prefix))
  );
}

/**
 * Render safe inline formatting (**bold**, `code`, and internal portal links)
 * without dangerouslySetInnerHTML.
 */
function renderInlineText(text, onNavigate) {
  const tokenRegex =
    /(\*\*[^*]+\*\*|`[^`]+`|\/(?:customer|technician|admin)\/[a-zA-Z0-9/_-]+|\/login|\/register)/g;
  const parts = String(text).split(tokenRegex);

  return parts.map((part, idx) => {
    if (!part) return null;

    if (part.startsWith('**') && part.endsWith('**')) {
      return (
        <strong key={idx} className="font-bold">
          {part.slice(2, -2)}
        </strong>
      );
    }

    if (part.startsWith('`') && part.endsWith('`')) {
      const inner = part.slice(1, -1);
      if (isInternalAppRoute(inner)) {
        return (
          <Link
            key={idx}
            to={inner}
            onClick={onNavigate}
            className="inline-flex items-center gap-0.5 font-semibold text-primary-600 dark:text-primary-400 underline underline-offset-2 hover:text-primary-700"
          >
            <span>{inner}</span>
            <ExternalLink className="w-2.5 h-2.5" />
          </Link>
        );
      }
      return (
        <code
          key={idx}
          className="px-1 py-0.5 rounded bg-surface-200/80 dark:bg-surface-300/80 font-mono text-[11px]"
        >
          {inner}
        </code>
      );
    }

    if (isInternalAppRoute(part)) {
      return (
        <Link
          key={idx}
          to={part}
          onClick={onNavigate}
          className="inline-flex items-center gap-0.5 font-semibold text-primary-600 dark:text-primary-400 underline underline-offset-2 hover:text-primary-700"
        >
          <span>{part}</span>
          <ExternalLink className="w-2.5 h-2.5" />
        </Link>
      );
    }

    return <span key={idx}>{part}</span>;
  });
}

function FormattedContent({ content, isUser, onNavigate }) {
  const lines = String(content || '').split('\n');

  return (
    <div className="space-y-1 text-xs sm:text-[13px] leading-relaxed break-words">
      {lines.map((line, idx) => {
        const trimmed = line.trim();
        if (!trimmed) return <div key={idx} className="h-1" />;

        if (isUser) {
          return <p key={idx}>{line}</p>;
        }

        if (trimmed.startsWith('• ') || trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
          return (
            <div key={idx} className="flex items-start gap-1.5 pl-1">
              <span className="text-primary-500 font-bold mt-0.5">•</span>
              <span className="flex-1">{renderInlineText(trimmed.slice(2), onNavigate)}</span>
            </div>
          );
        }

        return <p key={idx}>{renderInlineText(line, onNavigate)}</p>;
      })}
    </div>
  );
}

export default function FixItAIMessage({
  message,
  activePendingActionId,
  confirmLoading,
  onConfirmAction,
  onCancelAction,
  onNavigate,
}) {
  const isUser = message.role === 'USER' || message.role === 'user';
  const card = message.confirmationCard;
  const isCardActive = Boolean(
    card && activePendingActionId && card.actionId === activePendingActionId
  );

  return (
    <div className={`flex items-start gap-2.5 ${isUser ? 'flex-row-reverse' : ''} animate-fade-in`}>
      {/* Avatar */}
      <div
        className={`
          w-7 h-7 rounded-xl flex items-center justify-center shrink-0 mt-0.5 shadow-2xs
          ${isUser
            ? 'bg-surface-900 dark:bg-primary-700 text-white'
            : 'bg-primary-600 text-white'}
        `}
      >
        {isUser ? <User className="w-3.5 h-3.5" /> : <Sparkles className="w-3.5 h-3.5" />}
      </div>

      {/* Bubble */}
      <div className={`max-w-[85%] min-w-0 flex flex-col ${isUser ? 'items-end' : 'items-start'}`}>
        {!isUser && message.toolCalls?.length > 0 && (
          <FixItAIToolStatus tools={message.toolCalls} />
        )}

        <div
          className={`
            px-3.5 py-2.5 rounded-2xl shadow-2xs
            ${isUser
              ? 'bg-primary-600 text-white rounded-tr-sm'
              : 'bg-white dark:bg-[#1a2234] text-surface-800 dark:text-surface-800 border border-surface-200 dark:border-surface-300 rounded-tl-sm'}
          `}
        >
          <FormattedContent
            content={message.content}
            isUser={isUser}
            onNavigate={onNavigate}
          />

          {!isUser && card && (
            <FixItAIConfirmationCard
              card={card}
              isActive={isCardActive}
              loading={confirmLoading}
              onConfirm={onConfirmAction}
              onCancel={onCancelAction}
            />
          )}
        </div>

        {message.createdAt && (
          <span className="text-[10px] text-surface-400 mt-1 px-1">
            {format(new Date(message.createdAt), 'HH:mm')}
          </span>
        )}
      </div>
    </div>
  );
}
