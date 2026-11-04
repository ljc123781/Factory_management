import { Layout, Menu, Tag, Typography } from 'antd';
import { Link, Outlet, useLocation } from 'react-router-dom';

const { Header, Content, Footer } = Layout;

const items = [
  { key: '/tablet/logistics', label: <Link to="/tablet/logistics">物流</Link> },
  { key: '/tablet/production', label: <Link to="/tablet/production">生产</Link> },
  { key: '/tablet/qc', label: <Link to="/tablet/qc">品控</Link> },
  { key: '/tablet/packing', label: <Link to="/tablet/packing">包装</Link> },
];

export default function TabletLayout() {
  const location = useLocation();

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Header
        style={{
          background: '#fff',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingInline: 12,
          height: 56,
        }}
      >
        <Typography.Text strong>现场作业</Typography.Text>
        <Tag color="orange">未登录（认证在 T09 接入）</Tag>
      </Header>
      <Content style={{ padding: 12 }}>
        <Outlet />
      </Content>
      <Footer style={{ padding: 0, position: 'sticky', bottom: 0 }}>
        <Menu mode="horizontal" selectedKeys={[location.pathname]} items={items} style={{ justifyContent: 'center' }} />
      </Footer>
    </Layout>
  );
}
