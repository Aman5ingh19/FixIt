import { lazy, Suspense, useEffect } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './contexts/AuthContext';
import api from './services/api';
import { PageSpinner } from './components/common/Spinner';
import ProtectedRoute from './components/guards/ProtectedRoute';
import RoleGuard from './components/guards/RoleGuard';

// Public
const LandingPage = lazy(() => import('./pages/landing/LandingPage'));
const LoginPage = lazy(() => import('./pages/auth/LoginPage'));
const RegisterPage = lazy(() => import('./pages/auth/RegisterPage'));
const ResetPasswordPage = lazy(() => import('./pages/auth/ResetPasswordPage'));

// Customer (Eagerly loaded for instant transitions during booking & payment)
import CustomerDashboard from './pages/customer/CustomerDashboard';
import CreateRequestPage from './pages/customer/CreateRequestPage';
import ActiveRequestsPage from './pages/customer/ActiveRequestsPage';
import RequestDetailPage from './pages/customer/RequestDetailPage';
const AdminRequestDetailPage = RequestDetailPage;
const RequestHistoryPage = lazy(() => import('./pages/customer/RequestHistoryPage'));
const PaymentHistoryPage = lazy(() => import('./pages/customer/PaymentHistoryPage'));
const ReviewPage = lazy(() => import('./pages/customer/ReviewPage'));

// Technician
const TechnicianDashboard = lazy(() => import('./pages/technician/TechnicianDashboard'));
const AvailableRequestsPage = lazy(() => import('./pages/technician/AvailableRequestsPage'));
const AssignedJobsPage = lazy(() => import('./pages/technician/AssignedJobsPage'));

// Admin
const AdminDashboard = lazy(() => import('./pages/admin/AdminDashboard'));
const AdminTechniciansPage = lazy(() => import('./pages/admin/AdminTechniciansPage'));
const AdminRequestsPage = lazy(() => import('./pages/admin/AdminRequestsPage'));
const AdminPaymentsPage = lazy(() => import('./pages/admin/AdminPaymentsPage'));
const AdminActivityLogPage = lazy(() => import('./pages/admin/AdminActivityLogPage'));

// Shared
const NotificationsPage = lazy(() => import('./pages/shared/NotificationsPage'));
const ProfilePage = lazy(() => import('./pages/shared/ProfilePage'));
const AboutPage = lazy(() => import('./pages/shared/AboutPage'));
const HowToUsePage = lazy(() => import('./pages/shared/HowToUsePage'));
const SettingsPage = lazy(() => import('./pages/shared/SettingsPage'));

import { AuthRequiredModal } from './components/common';
import { FixItAIAssistant } from './components/ai';

function AppRoutes() {
  const { isAuthenticated, user, isGuest } = useAuth();

  // Pre-warm the backend server on initial app load so login/reset actions are instant
  useEffect(() => {
    api.get('/health').catch(() => {});
  }, []);

  const getDefaultRoute = () => {
    if (!user) return '/login';
    switch (user.role) {
      case 'ADMIN': return '/admin/dashboard';
      case 'TECHNICIAN': return '/technician/dashboard';
      case 'CUSTOMER': return '/customer/dashboard';
      default: return '/login';
    }
  };

  const P = ({ children }) => <ProtectedRoute>{children}</ProtectedRoute>;

  return (
    <>
      <AuthRequiredModal />
      <Suspense fallback={<PageSpinner />}>
        <Routes>
          {/* Public */}
          <Route path="/" element={isAuthenticated ? <Navigate to={getDefaultRoute()} replace /> : isGuest ? <LandingPage /> : <LoginPage />} />
          <Route path="/landing" element={<LandingPage />} />
          <Route path="/login" element={isAuthenticated ? <Navigate to={getDefaultRoute()} replace /> : <LoginPage />} />
          <Route path="/register" element={isAuthenticated ? <Navigate to={getDefaultRoute()} replace /> : <RegisterPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/about" element={<AboutPage />} />
          <Route path="/how-to-use" element={<HowToUsePage />} />

          {/* Customer */}
          <Route path="/customer/dashboard" element={<P><RoleGuard roles={['CUSTOMER']}><CustomerDashboard /></RoleGuard></P>} />
          <Route path="/customer/requests/new" element={<P><RoleGuard roles={['CUSTOMER']}><CreateRequestPage /></RoleGuard></P>} />
          <Route path="/customer/requests/active" element={<P><RoleGuard roles={['CUSTOMER']}><ActiveRequestsPage /></RoleGuard></P>} />
          <Route path="/customer/requests/history" element={<P><RoleGuard roles={['CUSTOMER']}><RequestHistoryPage /></RoleGuard></P>} />
          <Route path="/customer/requests/:id" element={<P><RoleGuard roles={['CUSTOMER']}><RequestDetailPage /></RoleGuard></P>} />
          <Route path="/customer/requests/:id/review" element={<P><RoleGuard roles={['CUSTOMER']}><ReviewPage /></RoleGuard></P>} />
          <Route path="/customer/payments" element={<P><RoleGuard roles={['CUSTOMER']}><PaymentHistoryPage /></RoleGuard></P>} />
          <Route path="/customer/notifications" element={<P><RoleGuard roles={['CUSTOMER']}><NotificationsPage /></RoleGuard></P>} />
          <Route path="/customer/profile" element={<P><RoleGuard roles={['CUSTOMER']}><ProfilePage /></RoleGuard></P>} />
          <Route path="/customer/about" element={<P><RoleGuard roles={['CUSTOMER']}><AboutPage /></RoleGuard></P>} />
          <Route path="/customer/how-to-use" element={<P><RoleGuard roles={['CUSTOMER']}><HowToUsePage /></RoleGuard></P>} />
          <Route path="/customer/settings" element={<P><RoleGuard roles={['CUSTOMER']}><SettingsPage /></RoleGuard></P>} />

          {/* Technician */}
          <Route path="/technician/dashboard" element={<P><RoleGuard roles={['TECHNICIAN']}><TechnicianDashboard /></RoleGuard></P>} />
          <Route path="/technician/requests/available" element={<P><RoleGuard roles={['TECHNICIAN']}><AvailableRequestsPage /></RoleGuard></P>} />
          <Route path="/technician/jobs/assigned" element={<P><RoleGuard roles={['TECHNICIAN']}><AssignedJobsPage /></RoleGuard></P>} />
          <Route path="/technician/notifications" element={<P><RoleGuard roles={['TECHNICIAN']}><NotificationsPage /></RoleGuard></P>} />
          <Route path="/technician/profile" element={<P><RoleGuard roles={['TECHNICIAN']}><ProfilePage /></RoleGuard></P>} />
          <Route path="/technician/about" element={<P><RoleGuard roles={['TECHNICIAN']}><AboutPage /></RoleGuard></P>} />
          <Route path="/technician/how-to-use" element={<P><RoleGuard roles={['TECHNICIAN']}><HowToUsePage /></RoleGuard></P>} />
          <Route path="/technician/settings" element={<P><RoleGuard roles={['TECHNICIAN']}><SettingsPage /></RoleGuard></P>} />

          {/* Admin */}
          <Route path="/admin/dashboard" element={<P><RoleGuard roles={['ADMIN']}><AdminDashboard /></RoleGuard></P>} />
          <Route path="/admin/technicians" element={<P><RoleGuard roles={['ADMIN']}><AdminTechniciansPage /></RoleGuard></P>} />
          <Route path="/admin/requests" element={<P><RoleGuard roles={['ADMIN']}><AdminRequestsPage /></RoleGuard></P>} />
          <Route path="/admin/requests/:id" element={<P><RoleGuard roles={['ADMIN']}><AdminRequestDetailPage /></RoleGuard></P>} />
          <Route path="/admin/payments" element={<P><RoleGuard roles={['ADMIN']}><AdminPaymentsPage /></RoleGuard></P>} />
          <Route path="/admin/activity-log" element={<P><RoleGuard roles={['ADMIN']}><AdminActivityLogPage /></RoleGuard></P>} />
          <Route path="/admin/notifications" element={<P><RoleGuard roles={['ADMIN']}><NotificationsPage /></RoleGuard></P>} />
          <Route path="/admin/profile" element={<P><RoleGuard roles={['ADMIN']}><ProfilePage /></RoleGuard></P>} />
          <Route path="/admin/about" element={<P><RoleGuard roles={['ADMIN']}><AboutPage /></RoleGuard></P>} />
          <Route path="/admin/how-to-use" element={<P><RoleGuard roles={['ADMIN']}><HowToUsePage /></RoleGuard></P>} />
          <Route path="/admin/settings" element={<P><RoleGuard roles={['ADMIN']}><SettingsPage /></RoleGuard></P>} />

          {/* Catch-all */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      <FixItAIAssistant />
    </>
  );
}

export default function App() {
  return <AppRoutes />;
}
