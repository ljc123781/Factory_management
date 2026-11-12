import { LogoutOutlined } from '@ant-design/icons';
import { Button, Layout, Menu, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { ROLE_LABELS } from '../auth/roles';
import type { Role } from '../auth/types';

const { Header, Content, Footer } = Layout;

const allItems: Array<{ key: string; roles: Role[]; label: string }> = [
  { key: '/tablet/logistics', roles: ['LOGISTICS'], label: '物流' },
  { key: '/tablet/production', roles: ['PRODUCTION'], label: '生产' },
  { key: '/tablet/qc', roles: ['QC'], label: '品控' },
  { key: '/tablet/packing', roles: ['PACKAGING'], label: '包装' },
  { key: '/tablet/exceptions', roles: ['LOGISTICS', 'PRODUCTION', 'QC', 'PACKAGING'], label: '异常' },
];

export default function TabletLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { user, logout } = useAuth();
  const [loggingOut, setLoggingOut] = useState(false);

  if (!user) return null;

  const visible = allItems.filter(
    (item) =>
      item.roles.includes(user.role) ||
      (user.role === 'ADMIN' && item.key !== '/tablet/exceptions'),
  );
  const items = visible.map((item) => ({ key: item.key, label: <Link to={item.key}>{item.label}</Link> }));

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
      <Header
        style={{
          background: '#fff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          paddingInline: 12,
          height: 56,
        }}
      >
        <div>
          <Typography.Text strong>现场作业</Typography.Text>
          <Tag color="orange" style={{ marginInlineStart: 8 }}>
            {ROLE_LABELS[user.role]}
          </Tag>
        </div>
        <Space size={8}>
          <div style={{ textAlign: 'right', lineHeight: 1.25 }}>
            <div style={{ fontSize: 14 }}>{user.name}</div>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {user.department?.name ?? user.email}
            </Typography.Text>
          </div>
          <Button size="small" icon={<LogoutOutlined />} onClick={handleLogout} loading={loggingOut}>
            退出
          </Button>
        </Space>
      </Header>
      <Content style={{ padding: 12 }}>
        <Outlet />
      </Content>
      <Footer style={{ padding: 0, position: 'sticky', bottom: 0 }}>
        <Menu
          mode="horizontal"
          selectedKeys={[location.pathname]}
          items={items}
          style={{ justifyContent: 'center', width: '100%' }}
        />
      </Footer>
    </Layout>
  );
}
