import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useSearchParams } from 'react-router-dom';
import { AuthProvider, useAuth } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { I18nProvider, useI18n } from './i18n';
import { AppLayout } from './components/layout/AppLayout';
import { DirectCallOverlay } from './components/calls/DirectCallOverlay';

// Route-level code splitting + hover prefetch loaders
const loadLoginPage = () => import('./pages/LoginPage').then((m) => ({ default: m.LoginPage }));
const loadGuestJoinPage = () =>
  import('./pages/GuestJoinPage').then((m) => ({ default: m.GuestJoinPage }));
const loadDashboardPage = () =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage }));
const loadMeetingRoomPage = () =>
  import('./pages/MeetingRoomPage').then((m) => ({ default: m.MeetingRoomPage }));
const loadUsersPage = () => import('./pages/UsersPage').then((m) => ({ default: m.UsersPage }));
const loadSettingsPage = () =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }));

const LoginPage = lazy(loadLoginPage);
const GuestJoinPage = lazy(loadGuestJoinPage);
const DashboardPage = lazy(loadDashboardPage);
const MeetingRoomPage = lazy(loadMeetingRoomPage);
const UsersPage = lazy(loadUsersPage);
const SettingsPage = lazy(loadSettingsPage);

export function prefetchRoute(path: string): void {
  if (path === '/') void loadDashboardPage();
  else if (path === '/settings') void loadSettingsPage();
  else if (path.startsWith('/meeting')) void loadMeetingRoomPage();
}

function PageFallback() {
  return (
    <div className="mx-auto max-w-3xl space-y-3 py-4">
      <div className="glass-subtle h-14 animate-pulse rounded-2xl" />
      <div className="glass-subtle h-16 animate-pulse rounded-2xl" />
      <div className="glass-subtle h-16 animate-pulse rounded-2xl" />
    </div>
  );
}

function FullscreenFallback() {
  const { t } = useI18n();
  return (
    <div className="flex h-screen items-center justify-center text-sm text-slate-500">
      {t('Loading…')}
    </div>
  );
}

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  if (loading) {
    return <FullscreenFallback />;
  }
  if (!user) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const { permissions } = useAuth();
  if (!permissions.canManageUsers) {
    return <Navigate to="/" replace />;
  }
  return <>{children}</>;
}

function PublicOnlyRoute({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const [searchParams] = useSearchParams();
  if (loading) return null;
  if (user) {
    const rawRedirect = searchParams.get('redirect');
    const safeRedirect =
      rawRedirect && rawRedirect.startsWith('/') && !rawRedirect.startsWith('//')
        ? rawRedirect
        : '/';
    return <Navigate to={safeRedirect} replace />;
  }
  return <>{children}</>;
}

export function App() {
  return (
    <I18nProvider>
      <ToastProvider>
        <AuthProvider>
          <BrowserRouter>
          <DirectCallOverlay />
          <Routes>
            <Route
              path="/join/:code"
              element={
                <Suspense fallback={<FullscreenFallback />}>
                  <GuestJoinPage />
                </Suspense>
              }
            />

            <Route
              path="/login"
              element={
                <PublicOnlyRoute>
                  <Suspense fallback={<FullscreenFallback />}>
                    <LoginPage />
                  </Suspense>
                </PublicOnlyRoute>
              }
            />

            <Route
              path="/meeting/:slug"
              element={
                <Suspense fallback={<FullscreenFallback />}>
                  <MeetingRoomPage />
                </Suspense>
              }
            />

            <Route
              element={
                <ProtectedRoute>
                  <AppLayout />
                </ProtectedRoute>
              }
            >
              <Route
                path="/"
                element={
                  <Suspense fallback={<PageFallback />}>
                    <DashboardPage />
                  </Suspense>
                }
              />
              <Route path="/rooms" element={<Navigate to="/" replace />} />
              <Route path="/schedule" element={<Navigate to="/" replace />} />
              <Route path="/presets" element={<Navigate to="/" replace />} />
              <Route path="/history" element={<Navigate to="/" replace />} />
              <Route path="/analytics" element={<Navigate to="/" replace />} />
              <Route
                path="/users"
                element={
                  <AdminRoute>
                    <Suspense fallback={<PageFallback />}>
                      <UsersPage />
                    </Suspense>
                  </AdminRoute>
                }
              />
              <Route
                path="/settings"
                element={
                  <Suspense fallback={<PageFallback />}>
                    <SettingsPage />
                  </Suspense>
                }
              />
            </Route>

            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </BrowserRouter>
        </AuthProvider>
      </ToastProvider>
    </I18nProvider>
  );
}

export default App;
