const { z } = require('zod');

const uuidSchema = z.string().uuid('Must be a valid UUID');

const attachmentSchema = z.object({
  imageUrl: z.string().url('Invalid attachment URL'),
  publicId: z.string().max(300).optional().nullable(),
  caption: z.string().max(200).optional().nullable(),
});

const chatRequestSchema = z
  .object({
    message: z
      .string()
      .trim()
      .min(1, 'Message cannot be empty')
      .max(2000, 'Message cannot exceed 2000 characters')
      .optional(),
    conversationId: uuidSchema.optional(),
    attachments: z.array(attachmentSchema).max(5, 'Maximum 5 attachments allowed').optional(),
    confirmationAction: z
      .object({
        actionId: z.string().trim().min(1).max(100),
        decision: z.enum(['confirm', 'cancel']),
      })
      .optional(),
    guestHistory: z
      .array(
        z.object({
          role: z.enum(['user', 'assistant']),
          content: z.string().trim().min(1).max(2000),
        })
      )
      .max(12)
      .optional(),
  })
  .refine((data) => Boolean(data.message || data.confirmationAction), {
    message: 'Either message or confirmationAction is required',
    path: ['message'],
  });

const historyQuerySchema = z.object({
  conversationId: uuidSchema.optional(),
});

// ── AI Tool Argument Validation Schemas ──

const priorityInputSchema = z.union([
  z.coerce.number().int().min(0).max(2),
  z
    .string()
    .trim()
    .transform((val, ctx) => {
      const upper = val.toUpperCase();
      if (upper === 'NORMAL' || upper === 'LOW' || upper === '0') return 0;
      if (upper === 'HIGH' || upper === '1') return 1;
      if (upper === 'URGENT' || upper === 'EMERGENCY' || upper === '2') return 2;
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Priority must be 0 (Normal), 1 (High), or 2 (Urgent)' });
      return z.NEVER;
    }),
]);

const TOOL_SCHEMAS = {
  search_services: z.object({
    query: z.string().trim().min(1, 'Search query is required').max(200),
    categoryName: z.string().trim().max(100).optional(),
  }),

  get_service_details: z
    .object({
      serviceId: uuidSchema.optional(),
      serviceName: z.string().trim().min(1).max(120).optional(),
    })
    .refine((d) => Boolean(d.serviceId || d.serviceName), {
      message: 'Provide either serviceId or serviceName',
    }),

  recommend_service: z.object({
    problemDescription: z.string().trim().min(3, 'Problem description is required').max(1000),
  }),

  find_technicians: z.object({
    serviceId: uuidSchema.optional(),
    serviceName: z.string().trim().max(120).optional(),
    city: z.string().trim().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(10).optional().default(5),
  }),

  get_technician_reviews: z
    .object({
      technicianUserId: uuidSchema.optional(),
      technicianProfileId: uuidSchema.optional(),
      technicianName: z.string().trim().min(1).max(120).optional(),
      limit: z.coerce.number().int().min(1).max(10).optional().default(5),
    })
    .refine((d) => Boolean(d.technicianUserId || d.technicianProfileId || d.technicianName), {
      message: 'Provide technicianUserId, technicianProfileId, or technicianName',
    }),

  collect_booking_details: z.object({
    serviceId: uuidSchema.optional(),
    serviceName: z.string().trim().max(120).optional(),
    title: z.string().trim().max(200).optional(),
    description: z.string().trim().max(2000).optional(),
    priority: priorityInputSchema.optional(),
    scheduledAt: z.string().trim().max(80).optional().nullable(),
    address: z.string().trim().max(500).optional(),
    city: z.string().trim().max(100).optional(),
    state: z.string().trim().max(100).optional(),
    zipCode: z.string().trim().max(10).optional(),
    country: z.string().trim().max(100).optional(),
    imageUrls: z
      .array(
        z.union([
          z.string().url('Invalid image URL').transform((url) => ({ imageUrl: url })),
          attachmentSchema,
        ])
      )
      .max(5, 'Maximum 5 images allowed')
      .optional(),
  }),

  check_technician_availability: z.object({
    serviceId: uuidSchema.optional(),
    serviceName: z.string().trim().max(120).optional(),
    city: z.string().trim().max(100).optional(),
  }),

  create_service_request: z.object({
    confirmed: z.boolean().optional().default(false),
  }),

  get_my_requests: z.object({
    status: z
      .enum(['PENDING', 'MATCHING', 'ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'])
      .optional(),
    search: z.string().trim().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(20).optional().default(10),
  }),

  get_request_details: z.object({
    requestId: uuidSchema,
  }),

  cancel_service_request: z.object({
    requestId: uuidSchema,
    cancelReason: z.string().trim().min(1, 'Cancel reason is required').max(500),
    confirmed: z.boolean().optional().default(false),
  }),

  get_payment_history: z.object({
    status: z.enum(['ALL', 'PENDING', 'PAID', 'FAILED', 'REFUNDED']).optional(),
    limit: z.coerce.number().int().min(1).max(20).optional().default(10),
  }),

  get_payment_status: z.object({
    requestId: uuidSchema,
  }),

  // ── Technician AI Tools ──
  get_technician_profile: z.object({}),

  get_available_jobs: z.object({
    search: z.string().trim().max(120).optional(),
    city: z.string().trim().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(20).optional().default(10),
  }),

  get_my_jobs: z.object({
    scope: z.enum(['assigned', 'history', 'all']).optional().default('assigned'),
    limit: z.coerce.number().int().min(1).max(20).optional().default(10),
  }),

  update_technician_availability: z.object({
    availability: z.enum(['ONLINE', 'OFFLINE']),
    confirmed: z.boolean().optional().default(false),
  }),

  respond_to_job_request: z.object({
    requestId: uuidSchema,
    decision: z.enum(['ACCEPT', 'REJECT']),
    confirmed: z.boolean().optional().default(false),
  }),

  update_job_status: z.object({
    requestId: uuidSchema,
    status: z.enum(['IN_PROGRESS', 'COMPLETED']),
    confirmed: z.boolean().optional().default(false),
  }),

  // ── Admin AI Tools ──
  admin_get_platform_stats: z.object({}),

  admin_list_requests: z.object({
    status: z
      .enum(['PENDING', 'MATCHING', 'ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED'])
      .optional(),
    search: z.string().trim().max(120).optional(),
    limit: z.coerce.number().int().min(1).max(20).optional().default(10),
  }),

  admin_list_technicians: z.object({
    verificationStatus: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
    availability: z.enum(['ONLINE', 'OFFLINE', 'BUSY']).optional(),
    city: z.string().trim().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(20).optional().default(10),
  }),

  admin_get_payments: z.object({
    status: z.enum(['ALL', 'PENDING', 'PAID', 'FAILED', 'REFUNDED']).optional(),
    requestId: uuidSchema.optional(),
    limit: z.coerce.number().int().min(1).max(20).optional().default(10),
  }),

  admin_get_activity_logs: z.object({
    action: z.string().trim().max(100).optional(),
    entity: z.string().trim().max(100).optional(),
    limit: z.coerce.number().int().min(1).max(20).optional().default(10),
  }),

  admin_verify_technician: z.object({
    technicianProfileId: uuidSchema,
    verificationStatus: z.enum(['APPROVED', 'REJECTED']),
    confirmed: z.boolean().optional().default(false),
  }),

  admin_update_request_status: z.object({
    requestId: uuidSchema,
    status: z.enum(['MATCHING', 'ASSIGNED', 'ACCEPTED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED']),
    confirmed: z.boolean().optional().default(false),
  }),
};

module.exports = {
  chatRequestSchema,
  historyQuerySchema,
  TOOL_SCHEMAS,
};
