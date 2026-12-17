import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import {
  AuthGate,
  RequireDepartmentAccess,
  RequireRole,
} from './components/auth/RouteGuards';
import { DashboardProvider } from './context/DashboardContext';
import DashboardLayout from './layouts/DashboardLayout';
import AdminPage from './pages/AdminPage';
import AiAssistantPage from './pages/AiAssistantPage';
import DataUploadPage from './pages/DataUploadPage';
import NotFoundPage from './pages/NotFoundPage';
import OverviewPage from './pages/OverviewPage';
import FinancePage from './pages/departments/FinancePage';
import HrWorkforcePage from './pages/departments/HrWorkforcePage';
import ImportProcurementPage from './pages/departments/ImportProcurementPage';
import InventoryPage from './pages/departments/InventoryPage';
import LogisticsPage from './pages/departments/LogisticsPage';
import SalesPage from './pages/departments/SalesPage';

export default function App() {
  return (
    <DashboardProvider>
      <BrowserRouter>
        <AuthGate>
          <Routes>
            <Route path="/" element={<DashboardLayout />}>
              <Route index element={<OverviewPage />} />
              <Route
                path="sales"
                element={
                  <RequireDepartmentAccess departmentId="sales">
                    <SalesPage />
                  </RequireDepartmentAccess>
                }
              />
              <Route
                path="inventory"
                element={
                  <RequireDepartmentAccess departmentId="inventory">
                    <InventoryPage />
                  </RequireDepartmentAccess>
                }
              />
              <Route
                path="import-procurement"
                element={
                  <RequireDepartmentAccess departmentId="import-procurement">
                    <ImportProcurementPage />
                  </RequireDepartmentAccess>
                }
              />
              <Route
                path="logistics"
                element={
                  <RequireDepartmentAccess departmentId="logistics">
                    <LogisticsPage />
                  </RequireDepartmentAccess>
                }
              />
              <Route
                path="sales-inventory"
                element={<Navigate to="/sales" replace />}
              />
              <Route
                path="sales-marketing"
                element={<Navigate to="/sales" replace />}
              />
              <Route
                path="cold-storage"
                element={<Navigate to="/inventory" replace />}
              />
              <Route
                path="finance"
                element={
                  <RequireDepartmentAccess departmentId="finance">
                    <FinancePage />
                  </RequireDepartmentAccess>
                }
              />
              <Route
                path="hr-workforce"
                element={
                  <RequireDepartmentAccess departmentId="hr-workforce">
                    <HrWorkforcePage />
                  </RequireDepartmentAccess>
                }
              />
              <Route
                path="ai-assistant"
                element={<AiAssistantPage />}
              />
              <Route
                path="data-upload"
                element={
                  <RequireRole allowedRoles={['super_admin', 'department_staff']}>
                    <DataUploadPage />
                  </RequireRole>
                }
              />
              <Route
                path="administration"
                element={
                  <RequireRole allowedRoles={['super_admin']}>
                    <AdminPage />
                  </RequireRole>
                }
              />
              <Route path="*" element={<NotFoundPage />} />
            </Route>
          </Routes>
        </AuthGate>
      </BrowserRouter>
    </DashboardProvider>
  );
}
