jest.mock('../../src/services/service.service');
jest.mock('../../src/services/technician.service');
jest.mock('../../src/repositories/technician.repository');
jest.mock('../../src/services/request.service');
jest.mock('../../src/services/review.service');
jest.mock('../../src/services/payment.service');
jest.mock('../../src/repositories/activityLog.repository', () => ({
  create: jest.fn().mockResolvedValue({ id: 'log-1' }),
}));

const serviceService = require('../../src/services/service.service');
const technicianService = require('../../src/services/technician.service');
const technicianRepository = require('../../src/repositories/technician.repository');
const requestService = require('../../src/services/request.service');
const reviewService = require('../../src/services/review.service');
const paymentService = require('../../src/services/payment.service');
const {
  executeToolCall,
  executeConfirmedPendingAction,
  getToolDeclarationsForRole,
} = require('../../src/modules/ai/ai.tools');

const VALID_SERVICE_ID = '11111111-1111-4111-8111-111111111111';
const VALID_REQUEST_ID = '22222222-2222-4222-8222-222222222222';
const VALID_TECH_USER_ID = '33333333-3333-4333-8333-333333333333';
const VALID_TECH_PROFILE_ID = '55555555-5555-4555-8555-555555555555';
const CUSTOMER_USER = { id: '44444444-4444-4444-8444-444444444444', role: 'CUSTOMER', firstName: 'Rahul' };
const TECHNICIAN_USER = { id: VALID_TECH_USER_ID, role: 'TECHNICIAN', firstName: 'Vikram' };
const ADMIN_USER = { id: '66666666-6666-4666-8666-666666666666', role: 'ADMIN', firstName: 'Admin' };

describe('FixIt AI Tools — Validation, RBAC, Privacy & Business Logic', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('Service discovery: search_services and recommend_service match real catalog items', async () => {
    serviceService.searchServices.mockResolvedValue([
      {
        id: VALID_SERVICE_ID,
        name: 'AC Repair',
        slug: 'ac-repair',
        description: 'Split and window AC servicing and repair',
        basePrice: 400,
        category: { id: 'cat-1', name: 'HVAC' },
      },
    ]);

    const res = await executeToolCall('search_services', { query: 'AC' }, { user: null });
    expect(res.ok).toBe(true);
    expect(res.count).toBe(1);
    expect(res.services[0]).toMatchObject({
      id: VALID_SERVICE_ID,
      name: 'AC Repair',
      basePrice: 400,
      categoryName: 'HVAC',
    });

    serviceService.getAllCategories.mockResolvedValue([
      { id: 'cat-1', name: 'HVAC', description: 'AC and cooling' },
    ]);
    serviceService.getAllServices.mockResolvedValue({
      data: [
        {
          id: VALID_SERVICE_ID,
          name: 'AC Repair',
          slug: 'ac-repair',
          description: 'Split AC cooling repair',
          basePrice: 400,
          category: { id: 'cat-1', name: 'HVAC' },
        },
      ],
    });

    const rec = await executeToolCall(
      'recommend_service',
      { problemDescription: 'My AC is not cooling properly' },
      { user: null }
    );
    expect(rec.ok).toBe(true);
    expect(rec.recommendedServices[0].name).toBe('AC Repair');
  });

  test('Technician discovery strips private PII (email, phone, documents) and fetches reviews cleanly', async () => {
    technicianService.getAllTechnicians.mockResolvedValue({
      totalItems: 1,
      data: [
        {
          id: 'tech-prof-1',
          userId: VALID_TECH_USER_ID,
          bio: 'Master HVAC technician',
          experienceYears: 8,
          availability: 'ONLINE',
          verificationStatus: 'APPROVED',
          averageRating: 4.9,
          totalReviews: 12,
          totalJobsCompleted: 80,
          idDocumentUrl: 'https://secret-id-doc.example.com',
          certificateUrl: 'https://secret-cert.example.com',
          user: {
            id: VALID_TECH_USER_ID,
            firstName: 'Vikram',
            lastName: 'Singh',
            email: 'tech@fixit.com',
            phone: '+91-9111111111',
          },
          technicianServices: [{ service: { name: 'AC Repair' } }],
          serviceAreas: [{ city: 'Mumbai', state: 'Maharashtra' }],
        },
      ],
    });

    const res = await executeToolCall('find_technicians', { city: 'Mumbai' }, { user: null });
    expect(res.ok).toBe(true);
    expect(res.technicians).toHaveLength(1);
    expect(res.technicians[0].name).toBe('Vikram Singh');
    expect(res.technicians[0].email).toBeUndefined();
    expect(res.technicians[0].phone).toBeUndefined();
    expect(res.technicians[0].idDocumentUrl).toBeUndefined();
    expect(res.technicians[0].certificateUrl).toBeUndefined();

    reviewService.getTechnicianReviews.mockResolvedValue({
      totalItems: 1,
      data: [
        {
          rating: 5,
          comment: 'Very punctual and fixed cooling issue quickly',
          createdAt: '2026-01-10T10:00:00.000Z',
          author: { id: 'cust-1', firstName: 'Priya', lastName: 'Patel' },
          request: { service: { name: 'AC Repair' } },
        },
      ],
    });
    technicianRepository.findProfile.mockResolvedValue({
      id: 'tech-prof-1',
      userId: VALID_TECH_USER_ID,
      user: { id: VALID_TECH_USER_ID, firstName: 'Vikram', lastName: 'Singh' },
      averageRating: 4.9,
      totalReviews: 1,
      totalJobsCompleted: 80,
      technicianServices: [],
      serviceAreas: [],
    });

    const revRes = await executeToolCall(
      'get_technician_reviews',
      { technicianUserId: VALID_TECH_USER_ID },
      { user: null }
    );
    expect(revRes.ok).toBe(true);
    expect(revRes.reviews[0].customerFirstName).toBe('Priya');
    expect(revRes.reviews[0].rating).toBe(5);
  });

  test('Guest users cannot access protected booking, request, or payment tools', async () => {
    const guestCtx = { user: null };
    const bookRes = await executeToolCall(
      'collect_booking_details',
      { serviceId: VALID_SERVICE_ID, title: 'AC Repair' },
      guestCtx
    );
    expect(bookRes.ok).toBe(false);
    expect(bookRes.errorCode).toBe('AUTH_REQUIRED');
    expect(guestCtx.requiresAuth).toBe(true);

    const reqRes = await executeToolCall('get_my_requests', {}, { user: null });
    expect(reqRes.ok).toBe(false);
    expect(reqRes.errorCode).toBe('AUTH_REQUIRED');

    const payRes = await executeToolCall('get_payment_history', {}, { user: null });
    expect(payRes.ok).toBe(false);
    expect(payRes.errorCode).toBe('AUTH_REQUIRED');
  });

  test('RBAC: Non-customer roles (TECHNICIAN / ADMIN) are blocked from customer booking tools', async () => {
    const techCtx = { user: { id: VALID_TECH_USER_ID, role: 'TECHNICIAN' } };
    const res = await executeToolCall('get_my_requests', {}, techCtx);
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('FORBIDDEN');
  });

  test('Invalid tool arguments are rejected cleanly via Zod without crashing', async () => {
    const badUuid = await executeToolCall(
      'get_request_details',
      { requestId: 'not-a-uuid' },
      { user: CUSTOMER_USER }
    );
    expect(badUuid.ok).toBe(false);
    expect(badUuid.errorCode).toBe('INVALID_TOOL_ARGUMENTS');

    const badCancel = await executeToolCall(
      'cancel_service_request',
      { requestId: VALID_REQUEST_ID, cancelReason: '' },
      { user: CUSTOMER_USER }
    );
    expect(badCancel.ok).toBe(false);
    expect(badCancel.errorCode).toBe('INVALID_TOOL_ARGUMENTS');
  });

  test('Human approval gate blocks booking creation in same turn without prior explicit confirmation', async () => {
    serviceService.getServiceById.mockResolvedValue({
      id: VALID_SERVICE_ID,
      name: 'AC Repair',
      basePrice: 400,
      isActive: true,
      category: { id: 'cat-1', name: 'HVAC' },
    });

    const ctx = {
      user: CUSTOMER_USER,
      bookingDraft: null,
      pendingAction: null,
      existingPendingAction: null,
      pendingActionCreatedInCurrentTurn: false,
      userExplicitlyConfirmed: true,
      attachments: [],
    };

    const collectRes = await executeToolCall(
      'collect_booking_details',
      {
        serviceId: VALID_SERVICE_ID,
        title: 'AC not cooling properly',
        description: 'Split AC blowing warm air since yesterday evening',
        priority: 0,
        address: '42 Marine Drive',
        city: 'Mumbai',
        state: 'Maharashtra',
        zipCode: '400001',
      },
      ctx
    );

    expect(collectRes.ok).toBe(true);
    expect(collectRes.status).toBe('PENDING_CONFIRMATION');
    expect(ctx.confirmationCard).toBeTruthy();

    // Even if LLM immediately tries calling create_service_request(confirmed=true) in the SAME turn, block execution
    const prematureCreate = await executeToolCall(
      'create_service_request',
      { confirmed: true },
      ctx
    );
    expect(prematureCreate.status).toBe('PENDING_CONFIRMATION');
    expect(requestService.createRequest).not.toHaveBeenCalled();

    // Now simulate explicit confirmation in a subsequent turn using JWT user.id
    requestService.createRequest.mockResolvedValue({
      id: VALID_REQUEST_ID,
      title: 'AC not cooling properly',
      status: 'PENDING',
      priority: 0,
    });
    requestService.getRequestById.mockResolvedValue({
      id: VALID_REQUEST_ID,
      title: 'AC not cooling properly',
      status: 'MATCHING',
      priority: 0,
      service: { name: 'AC Repair', basePrice: 400 },
      location: { city: 'Mumbai' },
      assignments: [{ id: 'a1' }, { id: 'a2' }],
      createdAt: new Date().toISOString(),
    });

    const executed = await executeConfirmedPendingAction(ctx.pendingAction, CUSTOMER_USER);
    expect(executed.ok).toBe(true);
    expect(executed.status).toBe('EXECUTED');
    expect(executed.request.status).toBe('MATCHING');
    expect(executed.request.matchedTechniciansCount).toBe(2);
    expect(requestService.createRequest).toHaveBeenCalledWith(
      CUSTOMER_USER.id,
      expect.objectContaining({
        serviceId: VALID_SERVICE_ID,
        title: 'AC not cooling properly',
      })
    );
  });

  test('Cancellation respects ACCEPTED restriction and requires confirmation for PENDING requests', async () => {
    // 1. ACCEPTED request cannot be cancelled
    requestService.getRequestById.mockResolvedValueOnce({
      id: VALID_REQUEST_ID,
      title: 'Broken Socket',
      status: 'ACCEPTED',
      customerId: CUSTOMER_USER.id,
      service: { name: 'Wiring Repair' },
      location: { city: 'Mumbai' },
    });

    const blocked = await executeToolCall(
      'cancel_service_request',
      { requestId: VALID_REQUEST_ID, cancelReason: 'Changed mind', confirmed: true },
      { user: CUSTOMER_USER, existingPendingAction: null, userExplicitlyConfirmed: true }
    );
    expect(blocked.ok).toBe(false);
    expect(blocked.errorCode).toBe('CANNOT_CANCEL');
    expect(requestService.cancelRequest).not.toHaveBeenCalled();

    // 2. MATCHING request stages confirmation first
    requestService.getRequestById.mockResolvedValueOnce({
      id: VALID_REQUEST_ID,
      title: 'Broken Socket',
      status: 'MATCHING',
      customerId: CUSTOMER_USER.id,
      service: { name: 'Wiring Repair' },
      location: { city: 'Mumbai' },
    });

    const ctx = {
      user: CUSTOMER_USER,
      existingPendingAction: null,
      pendingActionCreatedInCurrentTurn: false,
      userExplicitlyConfirmed: false,
    };

    const staged = await executeToolCall(
      'cancel_service_request',
      { requestId: VALID_REQUEST_ID, cancelReason: 'Issue resolved', confirmed: false },
      ctx
    );
    expect(staged.ok).toBe(true);
    expect(staged.status).toBe('PENDING_CONFIRMATION');
    expect(ctx.confirmationCard.type).toBe('CANCEL_SERVICE_REQUEST');
    expect(requestService.cancelRequest).not.toHaveBeenCalled();

    // 3. Confirmed cancellation executes via requestService.cancelRequest
    requestService.cancelRequest.mockResolvedValueOnce({
      id: VALID_REQUEST_ID,
      title: 'Broken Socket',
      status: 'CANCELLED',
      cancelledAt: new Date().toISOString(),
      cancelReason: 'Issue resolved',
    });

    const exec = await executeConfirmedPendingAction(ctx.pendingAction, CUSTOMER_USER);
    expect(exec.ok).toBe(true);
    expect(exec.request.status).toBe('CANCELLED');
    expect(requestService.cancelRequest).toHaveBeenCalledWith(
      VALID_REQUEST_ID,
      CUSTOMER_USER.id,
      'Issue resolved'
    );
  });

  test('Payment status tool handles uninitiated payments cleanly without marking PAID', async () => {
    const notFoundErr = new Error('Payment not found');
    notFoundErr.errorCode = 'NOT_FOUND';
    notFoundErr.statusCode = 404;
    paymentService.getByRequestId.mockRejectedValueOnce(notFoundErr);

    requestService.getRequestById.mockResolvedValueOnce({
      id: VALID_REQUEST_ID,
      title: 'AC Repair',
      customerId: CUSTOMER_USER.id,
      service: { name: 'AC Repair', basePrice: 400 },
    });

    const res = await executeToolCall(
      'get_payment_status',
      { requestId: VALID_REQUEST_ID },
      { user: CUSTOMER_USER }
    );
    expect(res.ok).toBe(true);
    expect(res.payment.status).toBe('NOT_INITIATED');
    expect(res.payment.payableAmount).toBe(400);
    expect(res.payment.checkoutPath).toBe(`/customer/requests/${VALID_REQUEST_ID}`);
  });

  test('Role tool declaration scoping separates Guest, Customer, Technician, and Admin tools strictly', () => {
    const guestNames = getToolDeclarationsForRole(null).map((d) => d.name);
    const techNames = getToolDeclarationsForRole('TECHNICIAN').map((d) => d.name);
    const adminNames = getToolDeclarationsForRole('ADMIN').map((d) => d.name);
    const custNames = getToolDeclarationsForRole('CUSTOMER').map((d) => d.name);

    expect(guestNames).not.toContain('collect_booking_details');
    expect(techNames).toContain('get_available_jobs');
    expect(techNames).toContain('search_services');
    expect(techNames).not.toContain('create_service_request');
    expect(techNames).not.toContain('admin_verify_technician');
    expect(adminNames).toContain('admin_get_platform_stats');
    expect(adminNames).toContain('admin_verify_technician');
    expect(adminNames).not.toContain('respond_to_job_request');
    expect(custNames).not.toContain('get_available_jobs');
    expect(custNames).not.toContain('admin_get_platform_stats');
  });

  test('Technician available jobs tool filters open job offers without exposing customer phone/email and gates acceptance with confirmation', async () => {
    technicianService.getAvailableRequests.mockResolvedValue({
      totalItems: 2,
      data: [
        {
          id: 'assign-1',
          status: 'PENDING',
          assignedAt: '2026-12-01T10:00:00.000Z',
          request: {
            id: VALID_REQUEST_ID,
            title: 'AC cooling failure',
            description: 'Split AC blowing warm air',
            status: 'MATCHING',
            priority: 1,
            service: { name: 'AC Repair', basePrice: 400, category: { name: 'HVAC' } },
            customer: { firstName: 'Rahul', phone: '+91-9999999999', email: 'secret@fixit.com' },
            location: { address: '42 Marine Drive', city: 'Mumbai', state: 'Maharashtra', zipCode: '400001' },
          },
        },
        {
          id: 'assign-2',
          status: 'PENDING',
          assignedAt: '2026-12-01T11:00:00.000Z',
          request: {
            id: '77777777-7777-4777-8777-777777777777',
            title: 'Kitchen Tap Replacement',
            description: 'Tap leaking continuously',
            status: 'MATCHING',
            priority: 0,
            service: { name: 'Plumbing Repair', basePrice: 300, category: { name: 'Plumbing' } },
            location: { address: '12 FC Road', city: 'Pune', state: 'Maharashtra', zipCode: '411004' },
          },
        },
      ],
    });
    technicianService.getProfile.mockResolvedValue({
      verificationStatus: 'APPROVED',
      availability: 'ONLINE',
      technicianServices: [{ service: { name: 'AC Repair' } }],
      serviceAreas: [{ city: 'Mumbai' }],
    });

    const avail = await executeToolCall(
      'get_available_jobs',
      { search: 'AC', city: 'Mumbai' },
      { user: TECHNICIAN_USER }
    );
    expect(avail.ok).toBe(true);
    expect(avail.filteredCount).toBe(1);
    expect(avail.jobs[0].title).toBe('AC cooling failure');
    expect(avail.jobs[0].customerFirstName).toBeUndefined();
    expect(JSON.stringify(avail)).not.toContain('9999999999');
    expect(JSON.stringify(avail)).not.toContain('secret@fixit.com');

    // Respond stages confirmation card first
    const techCtx = {
      user: TECHNICIAN_USER,
      existingPendingAction: null,
      pendingActionCreatedInCurrentTurn: false,
      userExplicitlyConfirmed: false,
    };
    const staged = await executeToolCall(
      'respond_to_job_request',
      { requestId: VALID_REQUEST_ID, decision: 'ACCEPT', confirmed: false },
      techCtx
    );
    expect(staged.ok).toBe(true);
    expect(staged.status).toBe('PENDING_CONFIRMATION');
    expect(techCtx.confirmationCard.type).toBe('TECHNICIAN_JOB_RESPONSE');
    expect(technicianService.acceptRequest).not.toHaveBeenCalled();

    // Confirmed action executes via technicianService.acceptRequest
    technicianService.acceptRequest.mockResolvedValueOnce({
      id: VALID_REQUEST_ID,
      title: 'AC cooling failure',
      status: 'ACCEPTED',
    });
    const exec = await executeConfirmedPendingAction(techCtx.pendingAction, TECHNICIAN_USER);
    expect(exec.ok).toBe(true);
    expect(exec.status).toBe('EXECUTED');
    expect(technicianService.acceptRequest).toHaveBeenCalledWith(VALID_TECH_USER_ID, VALID_REQUEST_ID);
  });

  test('Cross-role RBAC prevents Customer from Technician/Admin tools and Admin from Technician actions', async () => {
    const custTech = await executeToolCall('get_available_jobs', {}, { user: CUSTOMER_USER });
    expect(custTech.ok).toBe(false);
    expect(custTech.errorCode).toBe('FORBIDDEN');

    const custAdmin = await executeToolCall('admin_get_platform_stats', {}, { user: CUSTOMER_USER });
    expect(custAdmin.ok).toBe(false);
    expect(custAdmin.errorCode).toBe('FORBIDDEN');

    const techAdmin = await executeToolCall(
      'admin_verify_technician',
      { technicianProfileId: VALID_TECH_PROFILE_ID, verificationStatus: 'APPROVED' },
      { user: TECHNICIAN_USER }
    );
    expect(techAdmin.ok).toBe(false);
    expect(techAdmin.errorCode).toBe('FORBIDDEN');

    const adminTech = await executeToolCall(
      'respond_to_job_request',
      { requestId: VALID_REQUEST_ID, decision: 'ACCEPT' },
      { user: ADMIN_USER }
    );
    expect(adminTech.ok).toBe(false);
    expect(adminTech.errorCode).toBe('FORBIDDEN');
  });

  test('Admin tools verify KYC with confirmation gate and enforce valid request status transitions', async () => {
    technicianRepository.findProfileById.mockResolvedValueOnce({
      id: VALID_TECH_PROFILE_ID,
      verificationStatus: 'PENDING',
      experienceYears: 5,
      user: { firstName: 'Ramesh', lastName: 'Kulkarni' },
      technicianServices: [{ service: { name: 'AC Repair' } }],
      serviceAreas: [{ city: 'Mumbai' }],
    });

    const adminCtx = {
      user: ADMIN_USER,
      existingPendingAction: null,
      pendingActionCreatedInCurrentTurn: false,
      userExplicitlyConfirmed: false,
    };

    const kycStaged = await executeToolCall(
      'admin_verify_technician',
      { technicianProfileId: VALID_TECH_PROFILE_ID, verificationStatus: 'APPROVED', confirmed: false },
      adminCtx
    );
    expect(kycStaged.ok).toBe(true);
    expect(kycStaged.status).toBe('PENDING_CONFIRMATION');
    expect(adminCtx.confirmationCard.type).toBe('ADMIN_VERIFY_TECHNICIAN');
    expect(technicianService.verifyTechnician).not.toHaveBeenCalled();

    technicianService.verifyTechnician.mockResolvedValueOnce({
      id: VALID_TECH_PROFILE_ID,
      verificationStatus: 'APPROVED',
      user: { firstName: 'Ramesh', lastName: 'Kulkarni' },
    });
    const kycExec = await executeConfirmedPendingAction(adminCtx.pendingAction, ADMIN_USER);
    expect(kycExec.ok).toBe(true);
    expect(kycExec.profile.verificationStatus).toBe('APPROVED');
    expect(technicianService.verifyTechnician).toHaveBeenCalledWith(VALID_TECH_PROFILE_ID, 'APPROVED');

    // Invalid status transition blocked before staging confirmation card
    requestService.getRequestById.mockResolvedValueOnce({
      id: VALID_REQUEST_ID,
      title: 'AC Repair',
      status: 'COMPLETED',
      service: { name: 'AC Repair' },
    });
    const invalidJump = await executeToolCall(
      'admin_update_request_status',
      { requestId: VALID_REQUEST_ID, status: 'CANCELLED', confirmed: true },
      { user: ADMIN_USER }
    );
    expect(invalidJump.ok).toBe(false);
    expect(invalidJump.errorCode).toBe('INVALID_STATUS_TRANSITION');
  });
});
