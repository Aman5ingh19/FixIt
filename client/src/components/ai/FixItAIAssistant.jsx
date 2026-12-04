import { useState, useEffect, useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../../contexts/AuthContext';
import aiApi from '../../services/ai.api';
import uploadApi from '../../services/upload.api';
import toast from 'react-hot-toast';
import FixItAIButton from './FixItAIButton';
import FixItAIChatWindow from './FixItAIChatWindow';

const GUEST_STORAGE_KEY = 'fixit_ai_guest_session';

const DEFAULT_PROMPTS_BY_ROLE = {
  CUSTOMER: [
    'AC not cooling',
    'Find technicians in Mumbai',
    'My active requests',
    'Payment history',
  ],
  TECHNICIAN: [
    'Any available jobs?',
    'My assigned jobs',
    'My profile & rating',
    'FixIt service catalog',
  ],
  ADMIN: [
    'Platform stats',
    'Pending KYC list',
    'Active requests',
    'Recent audit logs',
  ],
  GUEST: [
    'Available services',
    'Kitchen sink leaking',
    'Electricians in Mumbai',
  ],
};

const BUTTON_SUBTITLE_BY_ROLE = {
  CUSTOMER: 'Services • Technicians • Booking',
  TECHNICIAN: 'Available Jobs • Active • Profile',
  ADMIN: 'Platform KPIs • KYC • Requests',
  GUEST: 'Services • Technicians • Discovery',
};

const HIDDEN_PATH_PREFIXES = ['/login', '/register', '/reset-password'];

export default function FixItAIAssistant() {
  const { user, isAuthenticated, isCustomer } = useAuth();
  const location = useLocation();

  const userRole = isAuthenticated && user?.role ? user.role : 'GUEST';

  const [isOpen, setIsOpen] = useState(false);
  const [isMinimized, setIsMinimized] = useState(false);
  const [conversationId, setConversationId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [bookingDraft, setBookingDraft] = useState(null);
  const [activePendingActionId, setActivePendingActionId] = useState(null);
  const [suggestedPrompts, setSuggestedPrompts] = useState(DEFAULT_PROMPTS_BY_ROLE.GUEST);
  const [loading, setLoading] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [confirmLoading, setConfirmLoading] = useState(false);
  const [error, setError] = useState(null);
  const [lastFailedMessage, setLastFailedMessage] = useState(null);
  const [requiresAuth, setRequiresAuth] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const [uploadingImage, setUploadingImage] = useState(false);

  // Show FixIt AI across Customer, Technician, Admin portals + public landing; hide only on auth forms
  const path = location.pathname || '/';
  const isHiddenRoute = HIDDEN_PATH_PREFIXES.some((prefix) => path.startsWith(prefix));
  const shouldRender = !isHiddenRoute;

  // Load persisted history for authenticated users (Customer/Technician/Admin), or session context for Guest
  useEffect(() => {
    if (!shouldRender) return;

    // Reset transient UI state cleanly whenever user identity changes
    setError(null);
    setLastFailedMessage(null);
    setAttachments([]);

    if (isAuthenticated && user?.id) {
      setRequiresAuth(false);
      setSuggestedPrompts(DEFAULT_PROMPTS_BY_ROLE[userRole] || DEFAULT_PROMPTS_BY_ROLE.CUSTOMER);
      setHistoryLoading(true);
      aiApi
        .getHistory()
        .then((res) => {
          const data = res.data || {};
          setConversationId(data.conversationId || null);
          setMessages(data.messages || []);
          setBookingDraft(data.bookingDraft || null);
          setActivePendingActionId(data.pendingConfirmation?.actionId || null);
        })
        .catch(() => {
          setConversationId(null);
          setMessages([]);
          setBookingDraft(null);
          setActivePendingActionId(null);
        })
        .finally(() => setHistoryLoading(false));
    } else if (!isAuthenticated) {
      setConversationId(null);
      setBookingDraft(null);
      setActivePendingActionId(null);
      setSuggestedPrompts(DEFAULT_PROMPTS_BY_ROLE.GUEST);
      try {
        const saved = sessionStorage.getItem(GUEST_STORAGE_KEY);
        setMessages(saved ? JSON.parse(saved) : []);
      } catch {
        setMessages([]);
      }
    }
  }, [shouldRender, isAuthenticated, user?.id, userRole]);

  // Persist guest conversation within browser session
  useEffect(() => {
    if (!isAuthenticated && messages.length > 0) {
      try {
        sessionStorage.setItem(GUEST_STORAGE_KEY, JSON.stringify(messages.slice(-20)));
      } catch {
        // Ignore storage quota errors
      }
    }
  }, [isAuthenticated, messages]);

  const handleOpen = useCallback(() => {
    setIsOpen(true);
    setIsMinimized(false);
  }, []);

  const handleMinimize = useCallback(() => {
    setIsOpen(false);
    setIsMinimized(true);
  }, []);

  const handleClose = useCallback(() => {
    setIsOpen(false);
    setIsMinimized(false);
  }, []);

  const handleUploadImages = async (files) => {
    if (!isCustomer) return;
    if (attachments.length + files.length > 5) {
      toast.error('Maximum 5 photos allowed per request');
      return;
    }
    setUploadingImage(true);
    try {
      const res = await uploadApi.uploadImages(files, 'requests');
      const uploaded = (res.data?.images || []).map((img) => ({
        imageUrl: typeof img === 'string' ? img : img.imageUrl,
        publicId: (typeof img === 'object' && img?.publicId) || undefined,
      }));
      setAttachments((prev) => [...prev, ...uploaded].slice(0, 5));
      toast.success(`${uploaded.length} photo(s) attached`);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Failed to upload image');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleRemoveAttachment = (idx) => {
    setAttachments((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSendMessage = async (text) => {
    setError(null);
    setLastFailedMessage(null);

    const optimisticUserMsg = {
      id: `user_${Date.now()}`,
      role: 'USER',
      content: text,
      createdAt: new Date().toISOString(),
    };

    const nextMessages = [...messages, optimisticUserMsg];
    setMessages(nextMessages);
    setLoading(true);

    try {
      const guestHistory = !isAuthenticated
        ? messages.slice(-10).map((m) => ({
            role: m.role === 'USER' ? 'user' : 'assistant',
            content: m.content,
          }))
        : undefined;

      const res = await aiApi.sendMessage({
        message: text,
        conversationId: conversationId || undefined,
        attachments: isCustomer && attachments.length > 0 ? attachments : undefined,
        guestHistory,
      });

      const data = res.data || {};
      if (data.conversationId) setConversationId(data.conversationId);
      setBookingDraft(data.bookingDraft || null);
      setRequiresAuth(Boolean(data.requiresAuth));
      if (data.suggestedPrompts?.length) setSuggestedPrompts(data.suggestedPrompts);
      if (data.confirmationCard?.actionId) {
        setActivePendingActionId(data.confirmationCard.actionId);
      } else if (data.executedAction) {
        setActivePendingActionId(null);
        setAttachments([]);
      }

      const assistantMsg = {
        id: data.messageId || `assistant_${Date.now()}`,
        role: 'ASSISTANT',
        content: data.message,
        toolCalls: data.toolsExecuted || [],
        confirmationCard: data.confirmationCard || null,
        createdAt: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err) {
      const errMsg =
        err.response?.data?.message ||
        'Could not reach FixIt AI right now. Please try again.';
      setError(errMsg);
      setLastFailedMessage(text);
    } finally {
      setLoading(false);
    }
  };

  const handleRetry = () => {
    if (!lastFailedMessage || loading) return;
    // Remove duplicate optimistic message on retry
    setMessages((prev) => prev.slice(0, -1));
    handleSendMessage(lastFailedMessage);
  };

  const handleConfirmationDecision = async (actionId, decision) => {
    if (!isAuthenticated || confirmLoading) return;
    setError(null);
    setConfirmLoading(true);

    try {
      const res = await aiApi.sendMessage({
        conversationId: conversationId || undefined,
        confirmationAction: { actionId, decision },
      });

      const data = res.data || {};
      setActivePendingActionId(null);
      setBookingDraft(data.bookingDraft || null);
      if (data.suggestedPrompts?.length) setSuggestedPrompts(data.suggestedPrompts);
      if (data.executedAction?.ok && decision === 'confirm') {
        setAttachments([]);
      }

      const decisionMsg = {
        id: `user_confirm_${Date.now()}`,
        role: 'USER',
        content: decision === 'confirm' ? 'Confirmed action' : 'Cancelled action',
        createdAt: new Date().toISOString(),
      };

      const replyMsg = {
        id: data.messageId || `assistant_confirm_${Date.now()}`,
        role: 'ASSISTANT',
        content: data.message,
        toolCalls: data.toolsExecuted || [],
        createdAt: new Date().toISOString(),
      };

      setMessages((prev) => [...prev, decisionMsg, replyMsg]);
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not process confirmation');
    } finally {
      setConfirmLoading(false);
    }
  };

  const handleClearHistory = async () => {
    try {
      if (isAuthenticated) {
        await aiApi.clearHistory(conversationId || undefined);
      } else {
        sessionStorage.removeItem(GUEST_STORAGE_KEY);
      }
      setConversationId(null);
      setMessages([]);
      setBookingDraft(null);
      setActivePendingActionId(null);
      setAttachments([]);
      setError(null);
      setRequiresAuth(false);
      setSuggestedPrompts(DEFAULT_PROMPTS_BY_ROLE[userRole] || DEFAULT_PROMPTS_BY_ROLE.GUEST);
      toast.success('AI conversation cleared');
    } catch {
      toast.error('Failed to clear conversation');
    }
  };

  if (!shouldRender) return null;

  return (
    <>
      {!isOpen && (
        <FixItAIButton
          onClick={handleOpen}
          isMinimized={isMinimized}
          hasPendingConfirmation={Boolean(activePendingActionId)}
          unreadBadge={messages.length > 0}
          subtitle={BUTTON_SUBTITLE_BY_ROLE[userRole] || BUTTON_SUBTITLE_BY_ROLE.GUEST}
        />
      )}

      <FixItAIChatWindow
        isOpen={isOpen}
        isAuthenticated={isAuthenticated}
        isCustomer={isCustomer}
        userRole={userRole}
        messages={messages}
        loading={loading}
        historyLoading={historyLoading}
        confirmLoading={confirmLoading}
        error={error}
        requiresAuth={requiresAuth}
        suggestedPrompts={suggestedPrompts}
        activePendingActionId={activePendingActionId}
        bookingDraft={bookingDraft}
        attachments={attachments}
        uploadingImage={uploadingImage}
        onSendMessage={handleSendMessage}
        onRetry={lastFailedMessage ? handleRetry : null}
        onConfirmAction={(actionId) => handleConfirmationDecision(actionId, 'confirm')}
        onCancelAction={(actionId) => handleConfirmationDecision(actionId, 'cancel')}
        onClearHistory={handleClearHistory}
        onUploadImages={handleUploadImages}
        onRemoveAttachment={handleRemoveAttachment}
        onMinimize={handleMinimize}
        onClose={handleClose}
      />
    </>
  );
}
