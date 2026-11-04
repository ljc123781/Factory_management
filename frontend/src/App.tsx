import { Navigate, Route, Routes } from 'react-router-dom';
import AdminLayout from './app/AdminLayout';
import TabletLayout from './app/TabletLayout';
import DashboardPage from './pages/admin/DashboardPage';
import ExceptionsPage from './pages/admin/ExceptionsPage';
import InventoryPage from './pages/admin/InventoryPage';
import MasterDataPage from './pages/admin/MasterDataPage';
import NotificationsPage from './pages/admin/NotificationsPage';
import OrdersPage from './pages/admin/OrdersPage';
import LoginPage from './pages/LoginPage';
import LogisticsPage from './pages/tablet/LogisticsPage';
import PackingPage from './pages/tablet/PackingPage';
import ProductionPage from './pages/tablet/ProductionPage';
import QcPage from './pages/tablet/QcPage';

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Navigate to="/admin" replace />} />
      <Route path="/login" element={<LoginPage />} />
      <Route path="/admin" element={<AdminLayout />}>
        <Route index element={<DashboardPage />} />
        <Route path="orders" element={<OrdersPage />} />
        <Route path="master-data" element={<MasterDataPage />} />
        <Route path="inventory" element={<InventoryPage />} />
        <Route path="notifications" element={<NotificationsPage />} />
        <Route path="exceptions" element={<ExceptionsPage />} />
      </Route>
      <Route path="/tablet" element={<TabletLayout />}>
        <Route index element={<Navigate to="/tablet/logistics" replace />} />
        <Route path="logistics" element={<LogisticsPage />} />
        <Route path="production" element={<ProductionPage />} />
        <Route path="qc" element={<QcPage />} />
        <Route path="packing" element={<PackingPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/admin" replace />} />
    </Routes>
  );
}
