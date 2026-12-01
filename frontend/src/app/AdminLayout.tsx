import {
  AppstoreOutlined,
  BellOutlined,
  DatabaseOutlined,
  ExceptionOutlined,
  FileTextOutlined,
  HomeOutlined,
  LogoutOutlined,
} from '@ant-design/icons';
import { Button, Layout, Menu, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { ROLE_LABELS } from '../auth/roles';

const { Header, Sider, Content } = Layout;

const items = [
  { key: '/admin', icon: <HomeOutlined />, label: <Link to="/admin">看板</Link> },
  { key: '/admin/orders', icon: <FileTextOutlined />, label: <Link to="/admin/orders">订单</Link> },
  { key: '/admin/master-data', icon: <AppstoreOutlined />, label: <Link to="/admin/master-data">基础数据</Link> },
  { key: '/admin/inventory', icon: <DatabaseOutlined />, label: <Link to="/admin/inventory">库存</Link> },
  { key: '/admin/notifications', icon: <BellOutlined />, label: <Link to="/admin/notifications">通知</Link> },
  { key: '/admin/exceptions', icon: <ExceptionOutlined />, label: <Link to="/admin/exceptions">异常</Link> },
];

export default function AdminLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [loggingOut, setLoggingOut] = useState(false);

  if (!user) return null;

  const handleLogout = async () => {
    setLoggingOut(true);
    try {
      await logout();
      navigate('/login', { replace: true });
    } finally {
      setLoggingOut(false);
    }
  };

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider theme="dark" breakpoint="lg" collapsedWidth="0">
        <div style={{ color: '#fff', padding: 16, fontWeight: 600 }}>工厂协同系统</div>
        <Menu theme="dark" mode="inline" selectedKeys={[location.pathname]} items={items} />
      </Sider>
      <Layout>
        <Header
          className="admin-header"
          style={{
            background: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            paddingInline: 16,
            height: 64,
          }}
        >
          <Typography.Text strong className="admin-header-title">
            管理后台
          </Typography.Text>
          <Space size="middle" className="admin-header-user">
            <div className="admin-user-meta" style={{ textAlign: 'right', lineHeight: 1.3 }}>
              <div>{user.name}</div>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {ROLE_LABELS[user.role]}
                {user.department ? ` · ${user.department.name}` : ''}
              </Typography.Text>
            </div>
            <Tag color="blue" className="admin-user-email">
              {user.email}
            </Tag>
            <Button icon={<LogoutOutlined />} onClick={handleLogout} loading={loggingOut}>
              退出
            </Button>
          </Space>
        </Header>
        <Content style={{ margin: 16 }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
