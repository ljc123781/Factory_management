import { Route, Routes } from 'react-router-dom';
import AdminLayout from './app/AdminLayout';
import TabletLayout from './app/TabletLayout';
import { RequireAuth, RequireRole, RoleHomeRedirect } from './auth/guards';
import DashboardPage from './pages/admin/DashboardPage';
import ExceptionsPage from './pages/admin/ExceptionsPage';
import InventoryPage from './pages/admin/InventoryPage';
import MasterDataPage from './pages/admin/MasterDataPage';
import NotificationsPage from './pages/admin/NotificationsPage';
import OrderCreatePage from './pages/admin/OrderCreatePage';
import OrderDetailPage from './pages/admin/OrderDetailPage';
import OrdersPage from './pages/admin/OrdersPage';
import PurchaseCreatePage from './pages/admin/PurchaseCreatePage';
import PurchaseDetailPage from './pages/admin/PurchaseDetailPage';
import LoginPage from './pages/LoginPage';
import LogisticsPage from './pages/tablet/LogisticsPage';
import ShippingPage from './pages/tablet/ShippingPage';
import PackingPage from './pages/tablet/PackingPage';
import ProductionPage from './pages/tablet/ProductionPage';
import QcPage from './pages/tablet/QcPage';
import TabletExceptionsPage from './pages/tablet/ExceptionsPage';

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />

      <Route element={<RequireAuth />}>
        <Route path="/" element={<RoleHomeRedirect />} />

        <Route
          path="/admin"
          element={
            <RequireRole roles={['ADMIN']}>
              <AdminLayout />
            </RequireRole>
          }
        >
          <Route index element={<DashboardPage />} />
          <Route path="orders" element={<OrdersPage />} />
          <Route path="orders/new" element={<OrderCreatePage />} />
          <Route path="orders/:id" element={<OrderDetailPage />} />
          <Route path="orders/:orderId/purchase/new" element={<PurchaseCreatePage />} />
          <Route path="purchase-orders/:id" element={<PurchaseDetailPage />} />
          <Route path="master-data" element={<MasterDataPage />} />
          <Route path="inventory" element={<InventoryPage />} />
          <Route path="notifications" element={<NotificationsPage />} />
          <Route path="exceptions" element={<ExceptionsPage />} />
        </Route>

        <Route path="/tablet" element={<TabletLayout />}>
          <Route index element={<RoleHomeRedirect />} />
          <Route
            path="logistics"
            element={
              <RequireRole roles={['LOGISTICS', 'ADMIN']}>
                <LogisticsPage />
              </RequireRole>
            }
          />
          <Route
            path="logistics/shipping"
            element={
              <RequireRole roles={['LOGISTICS', 'ADMIN']}>
                <ShippingPage />
              </RequireRole>
            }
          />
          <Route
            path="production"
            element={
              <RequireRole roles={['PRODUCTION', 'ADMIN']}>
                <ProductionPage />
              </RequireRole>
            }
          />
          <Route
            path="qc"
            element={
              <RequireRole roles={['QC', 'ADMIN']}>
                <QcPage />
              </RequireRole>
            }
          />
          <Route
            path="packing"
            element={
              <RequireRole roles={['PACKAGING', 'ADMIN']}>
                <PackingPage />
              </RequireRole>
            }
          />
          <Route
            path="exceptions"
            element={
              <RequireRole roles={['LOGISTICS', 'PRODUCTION', 'QC', 'PACKAGING']}>
                <TabletExceptionsPage />
              </RequireRole>
            }
          />
        </Route>

        <Route path="*" element={<RoleHomeRedirect />} />
      </Route>
    </Routes>
  );
}
