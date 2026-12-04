const { Prisma } = require('@prisma/client');
const prisma = require('../../config/database');
const { AuthorizationError, NotFoundError, AppError } = require('../../utils/errors');
const { runAgentTurn } = require('./ai.agent');
const { executeConfirmedPendingAction } = require('./ai.tools');
const logger = require('../../config/logger');

const CONTEXT_HISTORY_LIMIT = 14;
const ALLOWED_AI_ROLES = new Set(['CUSTOMER', 'TECHNICIAN', 'ADMIN']);

const CONFIRMATION_TOOL_NAMES = {
  CREATE_SERVICE_REQUEST: 'create_service_request',
  CANCEL_SERVICE_REQUEST: 'cancel_service_request',
  TECHNICIAN_AVAILABILITY: 'update_technician_availability',
  TECHNICIAN_JOB_RESPONSE: 'respond_to_job_request',
  TECHNICIAN_UPDATE_JOB_STATUS: 'update_job_status',
  ADMIN_VERIFY_TECHNICIAN: 'admin_verify_technician',
  ADMIN_UPDATE_REQUEST_STATUS: 'admin_update_request_status',
};

function formatConfirmationOutcome(executionResult) {
  const { actionType, request, profile, decision } = executionResult;

  if (actionType === 'CREATE_SERVICE_REQUEST') {
    return {
      text: [
        'Your service request has been created successfully!',
        '',
        `• **Request ID:** \`${request.id}\``,
        `• **Service:** ${request.serviceName} (Estimated base price ₹${request.estimatedPrice})`,
        `• **Current Status:** ${request.status}`,
        `• **Priority:** ${request.priorityLabel}`,
        `• **Matched Technicians Dispatched:** ${request.matchedTechniciansCount}`,
        '',
        `You can track live updates, chat with your technician, or pay via Razorpay at \`/customer/requests/${request.id}\`.`,
      ].join('\n'),
      prompts: ['Check my active requests', 'How do I pay for this request?'],
    };
  }

  if (actionType === 'CANCEL_SERVICE_REQUEST') {
    return {
      text: [
        'Your service request has been cancelled.',
        '',
        `• **Request ID:** \`${request.id}\``,
        `• **Title:** ${request.title}`,
        `• **Status:** ${request.status}`,
        `• **Reason:** ${request.cancelReason}`,
      ].join('\n'),
      prompts: ['Book a new service', 'Show my active requests'],
    };
  }

  if (actionType === 'TECHNICIAN_AVAILABILITY') {
    return {
      text: `Your availability is now **${profile.availability}**! Track incoming requests at \`/technician/requests\`.`,
      prompts: ['Are there any available jobs for me?', 'Show my assigned jobs'],
    };
  }

  if (actionType === 'TECHNICIAN_JOB_RESPONSE') {
    return {
      text:
        decision === 'ACCEPT'
          ? [
              'Job request accepted! You can start working on it from `/technician/jobs`.',
              '',
              `• **Request ID:** \`${request.id}\``,
              `• **Title:** ${request.title}`,
              `• **Status:** ${request.status}`,
            ].join('\n')
          : `You have declined the job request **"${request.title}"** (\`${request.id}\`).`,
      prompts: ['Show my assigned jobs', 'Are there any available jobs for me?'],
    };
  }

  if (actionType === 'TECHNICIAN_UPDATE_JOB_STATUS') {
    return {
      text: [
        `Job status updated to **${request.status}**!`,
        '',
        `• **Request ID:** \`${request.id}\``,
        `• **Title:** ${request.title}`,
        'Check your workspace at `/technician/jobs`.',
      ].join('\n'),
      prompts: ['Show my assigned jobs', 'Check my technician profile & rating'],
    };
  }

  if (actionType === 'ADMIN_VERIFY_TECHNICIAN') {
    return {
      text: [
        `Technician KYC updated to **${profile.verificationStatus}**.`,
        '',
        `• **Technician:** ${profile.name || profile.id}`,
        `• **Profile ID:** \`${profile.id}\``,
        'View all profiles at `/admin/verifications`.',
      ].join('\n'),
      prompts: ['List technicians pending KYC approval', 'Show platform request & revenue stats'],
    };
  }

  if (actionType === 'ADMIN_UPDATE_REQUEST_STATUS') {
    return {
      text: [
        `Request status transitioned to **${request.status}**.`,
        '',
        `• **Request ID:** \`${request.id}\``,
        `• **Title:** ${request.title}`,
        'Manage requests at `/admin/requests`.',
      ].join('\n'),
      prompts: ['Show active service requests', 'Show platform request & revenue stats'],
    };
  }

  return {
    text: 'Action completed successfully.',
    prompts: [],
  };
}

function toNullableJson(value) {
  return value === null || value === undefined ? Prisma.DbNull : value;
}

function sanitizeCardForClient(card) {
  if (!card) return null;
  // Do not expose raw internal payload unless needed; summary + actionId + type + status is clean & sufficient
  return {
    actionId: card.actionId,
    type: card.type,
    title: card.title,
    status: card.status,
    summary: card.summary,
  };
}

function formatMessageForClient(msg) {
  return {
    id: msg.id,
    role: msg.role,
    content: msg.content,
    toolCalls: msg.toolCalls || [],
    confirmationCard: msg.confirmationCard ? sanitizeCardForClient(msg.confirmationCard) : null,
    metadata: msg.metadata || null,
    createdAt: msg.createdAt,
  };
}

const aiService = {
  /**
   * Resolve or create an active conversation owned strictly by userId.
   */
  async _getOrCreateConversation(userId, conversationId) {
    if (conversationId) {
      const existing = await prisma.aiConversation.findUnique({
        where: { id: conversationId },
      });
      if (!existing) {
        throw new NotFoundError('AI conversation');
      }
      if (existing.userId !== userId) {
        throw new AuthorizationError('You can only access your own AI conversations');
      }
      return existing;
    }

    const active = await prisma.aiConversation.findFirst({
      where: { userId, isActive: true },
      orderBy: { updatedAt: 'desc' },
    });

    if (active) return active;

    return prisma.aiConversation.create({
      data: {
        userId,
        title: 'FixIt AI Conversation',
        isActive: true,
      },
    });
  },

  /**
   * Handle chat message or explicit confirmation action.
   */
  async handleChat({ user, body }) {
    const { message, conversationId, attachments = [], confirmationAction, guestHistory = [] } = body;

    // ── Guest Mode (Unauthenticated) ──
    if (!user) {
      if (confirmationAction) {
        return {
          conversationId: null,
          message: 'Please sign in or create a Customer account to confirm bookings or cancellations.',
          toolsExecuted: [],
          confirmationCard: null,
          bookingDraft: null,
          requiresAuth: true,
          usedFallback: false,
          suggestedPrompts: ['What repair services do you offer?', 'Find verified technicians in Mumbai'],
        };
      }

      const agentResult = await runAgentTurn({
        userMessage: message,
        historyMessages: guestHistory,
        user: null,
        bookingDraft: null,
        pendingAction: null,
        attachments: [],
      });

      return {
        conversationId: null,
        message: agentResult.text,
        toolsExecuted: agentResult.toolsExecuted,
        confirmationCard: null,
        bookingDraft: null,
        requiresAuth: agentResult.requiresAuth,
        usedFallback: agentResult.usedFallback,
        provider: agentResult.providerUsed || null,
        suggestedPrompts: agentResult.suggestedPrompts,
      };
    }

    // ── Authenticated Customer / Technician / Admin ──
    if (!ALLOWED_AI_ROLES.has(user.role)) {
      throw new AuthorizationError('Your account role is not authorized to use FixIt AI');
    }

    const conversation = await this._getOrCreateConversation(user.id, conversationId);

    // ── Handle Explicit Confirmation Card Action ──
    if (confirmationAction) {
      const pending = conversation.pendingAction;
      if (!pending || pending.actionId !== confirmationAction.actionId) {
        throw new AppError(
          'This confirmation request has expired or was already processed.',
          400,
          'INVALID_CONFIRMATION_ACTION'
        );
      }

      const userActionText =
        confirmationAction.decision === 'confirm'
          ? `Confirmed: ${pending.title}`
          : `Cancelled: ${pending.title}`;

      await prisma.aiMessage.create({
        data: {
          conversationId: conversation.id,
          role: 'USER',
          content: userActionText,
          metadata: { confirmationDecision: confirmationAction.decision, actionId: pending.actionId },
        },
      });

      if (confirmationAction.decision === 'cancel') {
        const cancelMessages = {
          CREATE_SERVICE_REQUEST:
            'No problem — I have cancelled this booking confirmation. Your draft details are still available if you would like to modify anything or start over.',
          CANCEL_SERVICE_REQUEST:
            'Understood — I have kept your service request active and did not cancel it.',
        };
        const cancelPromptsByRole = {
          TECHNICIAN: ['Are there any available jobs for me?', 'Show my assigned jobs'],
          ADMIN: ['Show platform request & revenue stats', 'List technicians pending KYC approval'],
        };

        const replyText =
          cancelMessages[pending.type] ||
          'Understood — I cancelled that pending action and made no changes.';

        const assistantMsg = await prisma.aiMessage.create({
          data: {
            conversationId: conversation.id,
            role: 'ASSISTANT',
            content: replyText,
            metadata: { actionAborted: pending.type },
          },
        });

        await prisma.aiConversation.update({
          where: { id: conversation.id },
          data: { pendingAction: Prisma.DbNull },
        });

        return {
          conversationId: conversation.id,
          messageId: assistantMsg.id,
          message: replyText,
          toolsExecuted: [],
          confirmationCard: null,
          bookingDraft: conversation.bookingDraft || null,
          executedAction: null,
          requiresAuth: false,
          usedFallback: false,
          suggestedPrompts:
            pending.type === 'CREATE_SERVICE_REQUEST'
              ? ['Change service priority to Urgent', 'Clear booking draft']
              : cancelPromptsByRole[user.role] || ['Show my active requests'],
        };
      }

      // Execute confirmed pending action using real FixIt services
      const executionResult = await executeConfirmedPendingAction(pending, user);

      if (!executionResult.ok) {
        const failText = `I could not complete that action: ${executionResult.message}`;
        const assistantMsg = await prisma.aiMessage.create({
          data: {
            conversationId: conversation.id,
            role: 'ASSISTANT',
            content: failText,
            toolCalls: [{ name: pending.type, status: executionResult.errorCode || 'ERROR' }],
          },
        });

        await prisma.aiConversation.update({
          where: { id: conversation.id },
          data: { pendingAction: Prisma.DbNull },
        });

        return {
          conversationId: conversation.id,
          messageId: assistantMsg.id,
          message: failText,
          toolsExecuted: [{ name: pending.type, status: executionResult.errorCode || 'ERROR' }],
          confirmationCard: null,
          bookingDraft: conversation.bookingDraft || null,
          executedAction: executionResult,
          requiresAuth: false,
          usedFallback: false,
          suggestedPrompts:
            user.role === 'TECHNICIAN'
              ? ['Are there any available jobs for me?', 'Show my assigned jobs']
              : user.role === 'ADMIN'
                ? ['Show platform request & revenue stats', 'List technicians pending KYC approval']
                : ['Review my booking details', 'Show my active requests'],
        };
      }

      const toolName = CONFIRMATION_TOOL_NAMES[executionResult.actionType] || executionResult.actionType;
      const formattedOutcome = formatConfirmationOutcome(executionResult);

      const assistantMsg = await prisma.aiMessage.create({
        data: {
          conversationId: conversation.id,
          role: 'ASSISTANT',
          content: formattedOutcome.text,
          toolCalls: [{ name: toolName, status: 'EXECUTED' }],
          metadata: { executedAction: executionResult },
        },
      });

      await prisma.aiConversation.update({
        where: { id: conversation.id },
        data: {
          pendingAction: Prisma.DbNull,
          bookingDraft:
            executionResult.actionType === 'CREATE_SERVICE_REQUEST'
              ? Prisma.DbNull
              : toNullableJson(conversation.bookingDraft),
        },
      });

      return {
        conversationId: conversation.id,
        messageId: assistantMsg.id,
        message: formattedOutcome.text,
        toolsExecuted: [{ name: toolName, status: 'EXECUTED' }],
        confirmationCard: null,
        bookingDraft:
          executionResult.actionType === 'CREATE_SERVICE_REQUEST'
            ? null
            : conversation.bookingDraft || null,
        executedAction: executionResult,
        requiresAuth: false,
        usedFallback: false,
        suggestedPrompts: formattedOutcome.prompts,
      };
    }

    // ── Regular Conversational Turn ──
    const recentMessages = await prisma.aiMessage.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: 'desc' },
      take: CONTEXT_HISTORY_LIMIT,
    });
    const historyChronological = recentMessages.reverse();

    // Persist incoming user message
    await prisma.aiMessage.create({
      data: {
        conversationId: conversation.id,
        role: 'USER',
        content: message,
        metadata: attachments.length > 0 ? { attachments } : undefined,
      },
    });

    const agentResult = await runAgentTurn({
      userMessage: message,
      historyMessages: historyChronological,
      user,
      bookingDraft: conversation.bookingDraft,
      pendingAction: conversation.pendingAction,
      attachments,
    });

    const sanitizedCard = sanitizeCardForClient(agentResult.confirmationCard);

    const assistantMsg = await prisma.aiMessage.create({
      data: {
        conversationId: conversation.id,
        role: 'ASSISTANT',
        content: agentResult.text,
        toolCalls: agentResult.toolsExecuted.length > 0 ? agentResult.toolsExecuted : undefined,
        confirmationCard: sanitizedCard || undefined,
        metadata: {
          usedFallback: agentResult.usedFallback,
          provider: agentResult.providerUsed || undefined,
          model: agentResult.modelUsed || undefined,
          executedAction: agentResult.executedAction || undefined,
        },
      },
    });

    // Update conversation state & short title on first turn
    const nextTitle =
      conversation.title === 'FixIt AI Conversation' && message
        ? message.slice(0, 60)
        : conversation.title;

    await prisma.aiConversation.update({
      where: { id: conversation.id },
      data: {
        title: nextTitle,
        bookingDraft: toNullableJson(agentResult.bookingDraft),
        pendingAction: toNullableJson(agentResult.pendingAction),
      },
    });

    logger.info('FixIt AI chat turn completed', {
      userId: user.id,
      conversationId: conversation.id,
      toolsCount: agentResult.toolsExecuted.length,
      usedFallback: agentResult.usedFallback,
      provider: agentResult.providerUsed || null,
      model: agentResult.modelUsed || null,
    });

    return {
      conversationId: conversation.id,
      messageId: assistantMsg.id,
      message: agentResult.text,
      toolsExecuted: agentResult.toolsExecuted,
      confirmationCard: sanitizedCard,
      bookingDraft: agentResult.bookingDraft || null,
      executedAction: agentResult.executedAction || null,
      requiresAuth: agentResult.requiresAuth,
      usedFallback: agentResult.usedFallback,
      provider: agentResult.providerUsed || null,
      suggestedPrompts: agentResult.suggestedPrompts,
    };
  },

  /**
   * Fetch persisted AI conversation history for the authenticated customer.
   */
  async getHistory({ userId, conversationId }) {
    let conversation;
    if (conversationId) {
      conversation = await prisma.aiConversation.findUnique({
        where: { id: conversationId },
      });
      if (!conversation) throw new NotFoundError('AI conversation');
      if (conversation.userId !== userId) {
        throw new AuthorizationError('You can only view your own AI conversation history');
      }
    } else {
      conversation = await prisma.aiConversation.findFirst({
        where: { userId, isActive: true },
        orderBy: { updatedAt: 'desc' },
      });
    }

    if (!conversation) {
      return {
        conversationId: null,
        messages: [],
        bookingDraft: null,
        pendingConfirmation: null,
      };
    }

    const messages = await prisma.aiMessage.findMany({
      where: { conversationId: conversation.id },
      orderBy: { createdAt: 'asc' },
      take: 100,
    });

    return {
      conversationId: conversation.id,
      title: conversation.title,
      messages: messages.map(formatMessageForClient),
      bookingDraft: conversation.bookingDraft || null,
      pendingConfirmation: sanitizeCardForClient(conversation.pendingAction),
    };
  },

  /**
   * Clear AI conversation history for the authenticated customer.
   */
  async clearHistory({ userId, conversationId }) {
    if (conversationId) {
      const existing = await prisma.aiConversation.findUnique({
        where: { id: conversationId },
      });
      if (!existing) throw new NotFoundError('AI conversation');
      if (existing.userId !== userId) {
        throw new AuthorizationError('You can only delete your own AI conversation history');
      }
      await prisma.aiConversation.delete({ where: { id: conversationId } });
      return { deletedCount: 1 };
    }

    const result = await prisma.aiConversation.deleteMany({
      where: { userId },
    });

    return { deletedCount: result.count };
  },
};

module.exports = aiService;
