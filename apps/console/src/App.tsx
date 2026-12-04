import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { Layout } from "./ui";
import { AuditPage } from "./pages/Audit";
import { CasesPage } from "./pages/Cases";
import { ConfirmPage } from "./pages/Confirm";
import { InstancesPage } from "./pages/Instances";
import { OverviewPage } from "./pages/Overview";
import { TaskDetailPage, TasksPage } from "./pages/Tasks";

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<OverviewPage />} />
          <Route path="tasks" element={<TasksPage />} />
          <Route path="tasks/:id" element={<TaskDetailPage />} />
          <Route path="audit" element={<AuditPage />} />
          <Route path="cases" element={<CasesPage />} />
          <Route path="instances" element={<InstancesPage />} />
        </Route>
        <Route path="confirm/:taskId" element={<ConfirmPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
