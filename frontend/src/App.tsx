import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import AdminLayout from './app/AdminLayout';
import TabletLayout from './app/TabletLayout';
import { RequireAuth, RequireRole, RoleHomeRedirect } from './auth/guards';
import LoginPage from './pages/LoginPage';

const DashboardPage = lazy(() => import('./pages/admin/DashboardPage'));
const ExceptionsPage = lazy(() => import('./pages/admin/ExceptionsPage'));
const InventoryPage = lazy(() => import('./pages/admin/InventoryPage'));
const MasterDataPage = lazy(() => import('./pages/admin/MasterDataPage'));
const NotificationsPage = lazy(() => import('./pages/admin/NotificationsPage'));
const OrderCreatePage = lazy(() => import('./pages/admin/OrderCreatePage'));
const OrderDetailPage = lazy(() => import('./pages/admin/OrderDetailPage'));
const OrdersPage = lazy(() => import('./pages/admin/OrdersPage'));
const PurchaseCreatePage = lazy(() => import('./pages/admin/PurchaseCreatePage'));
const PurchaseDetailPage = lazy(() => import('./pages/admin/PurchaseDetailPage'));
const LogisticsPage = lazy(() => import('./pages/tablet/LogisticsPage'));
const ShippingPage = lazy(() => import('./pages/tablet/ShippingPage'));
const PackingPage = lazy(() => import('./pages/tablet/PackingPage'));
const ProductionPage = lazy(() => import('./pages/tablet/ProductionPage'));
const QcPage = lazy(() => import('./pages/tablet/QcPage'));
const TabletExceptionsPage = lazy(() => import('./pages/tablet/ExceptionsPage'));

export default function App() {
  return (
    <Suspense
      fallback={
        <div style={{ padding: 48, color: '#666' }} role="status">
          页面加载中…
        </div>
      }
    >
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
    </Suspense>
  );
}
