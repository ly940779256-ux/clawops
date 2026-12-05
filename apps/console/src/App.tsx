import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { AuthProvider, RequireAuth } from "./auth";
import { I18nProvider } from "./i18n";
import { Layout } from "./ui";
import { AuditPage } from "./pages/Audit";
import { CasesPage } from "./pages/Cases";
import { ConfirmPage } from "./pages/Confirm";
import { InstancesPage } from "./pages/Instances";
import { LoginPage } from "./pages/Login";
import { OnboardPage } from "./pages/Onboard";
import { OverviewPage } from "./pages/Overview";
import { TaskDetailPage, TasksPage } from "./pages/Tasks";

export function App() {
  return (
    <I18nProvider>
      <AuthProvider>
        <BrowserRouter>
          <Routes>
            <Route path="login" element={<LoginPage />} />
            <Route element={<RequireAuth />}>
              <Route element={<Layout />}>
                <Route index element={<OverviewPage />} />
                <Route path="onboard" element={<OnboardPage />} />
                <Route path="tasks" element={<TasksPage />} />
                <Route path="tasks/:id" element={<TaskDetailPage />} />
                <Route path="audit" element={<AuditPage />} />
                <Route path="cases" element={<CasesPage />} />
                <Route path="instances" element={<InstancesPage />} />
              </Route>
              <Route path="confirm/:taskId" element={<ConfirmPage />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </I18nProvider>
  );
}
