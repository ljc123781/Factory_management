import { Alert, Button, Result, Spin } from 'antd';
import type { ReactNode } from 'react';
import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { ApiError } from '../lib/api';
import { useAuth } from './AuthProvider';
import { homePath } from './roles';
import type { Role } from './types';

export function SessionLoading() {
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#f5f5f5' }}>
      <Spin size="large" tip="正在确认登录状态…">
        <div style={{ width: 220, height: 80 }} />
      </Spin>
    </div>
  );
}

export function RequireAuth() {
  const { user, isLoading, error, retryMe } = useAuth();
  const location = useLocation();

  if (isLoading) return <SessionLoading />;

  if (error) {
    const message = error instanceof ApiError ? error.message : '无法连接服务器';
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 16 }}>
        <Result
          status="warning"
          title="无法确认登录状态"
          subTitle={<Alert type="warning" showIcon message={message} description="后端不可用时不会用本地假身份继续。" />}
          extra={
            <Button type="primary" onClick={retryMe}>
              重试
            </Button>
          }
        />
      </div>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return <Outlet />;
}

/** Route-level role gate. Unauthorized roles go to their own home, never a blank page. */
export function RequireRole({ roles, children }: { roles: Role[]; children: ReactNode }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  if (!roles.includes(user.role)) return <Navigate to={homePath(user.role)} replace />;
  return <>{children}</>;
}

/** `/` and `/tablet` land on the signed-in user's own area. */
export function RoleHomeRedirect() {
  const { user } = useAuth();
  if (!user) return <Navigate to="/login" replace />;
  return <Navigate to={homePath(user.role)} replace />;
}
