import {
  AppstoreOutlined,
  BellOutlined,
  DatabaseOutlined,
  ExceptionOutlined,
  FileTextOutlined,
  HomeOutlined,
  LogoutOutlined,
} from '@ant-design/icons';
import { Layout, Menu, Space, Tag, Typography } from 'antd';
import { Link, Outlet, useLocation } from 'react-router-dom';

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

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Sider theme="dark" breakpoint="lg" collapsedWidth="0">
        <div style={{ color: '#fff', padding: 16, fontWeight: 600 }}>工厂协同系统</div>
        <Menu theme="dark" mode="inline" selectedKeys={[location.pathname]} items={items} />
      </Sider>
      <Layout>
        <Header
          style={{
            background: '#fff',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingInline: 16,
          }}
        >
          <Typography.Text strong>管理后台</Typography.Text>
          <Space>
            <Tag color="blue">未登录（认证在 T09 接入）</Tag>
            <Link to="/login">
              <LogoutOutlined /> 登录
            </Link>
          </Space>
        </Header>
        <Content style={{ margin: 16 }}>
          <Outlet />
        </Content>
      </Layout>
    </Layout>
  );
}
