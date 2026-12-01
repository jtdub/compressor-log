import { Route, Routes } from "react-router";

import { AuthProvider, RequireAuth } from "./auth/AuthContext";
import AcceptInvitePage from "./pages/AcceptInvitePage";
import CreateOrgPage from "./pages/CreateOrgPage";
import ForgotPasswordPage from "./pages/ForgotPasswordPage";
import HomePage from "./pages/HomePage";
import LoginPage from "./pages/LoginPage";
import MembersPage from "./pages/MembersPage";
import OrgSettingsPage from "./pages/OrgSettingsPage";
import ResetPasswordPage from "./pages/ResetPasswordPage";
import SignupPage from "./pages/SignupPage";
import VerifyEmailPage from "./pages/VerifyEmailPage";

/** Hold the auth state and the routes of the app. */
export default function App() {
  return (
    <AuthProvider>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
        <Route path="/forgot-password" element={<ForgotPasswordPage />} />
        <Route path="/reset-password/:key" element={<ResetPasswordPage />} />
        <Route path="/verify-email/:key" element={<VerifyEmailPage />} />
        <Route path="/accept-invite/:token" element={<AcceptInvitePage />} />
        <Route
          path="/orgs/new"
          element={
            <RequireAuth>
              <CreateOrgPage />
            </RequireAuth>
          }
        />
        <Route
          path="/orgs/:orgId/settings"
          element={
            <RequireAuth>
              <OrgSettingsPage />
            </RequireAuth>
          }
        />
        <Route
          path="/orgs/:orgId/members"
          element={
            <RequireAuth>
              <MembersPage />
            </RequireAuth>
          }
        />
        <Route
          path="/"
          element={
            <RequireAuth>
              <HomePage />
            </RequireAuth>
          }
        />
      </Routes>
    </AuthProvider>
  );
}
