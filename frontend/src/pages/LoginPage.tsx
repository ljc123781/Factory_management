import { Card, Space, Typography } from 'antd';
import { Link } from 'react-router-dom';

export default function LoginPage() {
  return (
    <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#f0f2f5', padding: 16 }}>
      <Card style={{ width: 380, maxWidth: '100%' }}>
        <Typography.Title level={4} style={{ marginTop: 0 }}>
          工厂业务协同系统
        </Typography.Title>
        <Typography.Paragraph type="secondary">
          登录表单将在 T09 接入真实会话认证。当前页面仅用于确认前端路由与布局可用。
        </Typography.Paragraph>
        <Space direction="vertical">
          <Link to="/admin">进入管理端（未认证）</Link>
          <Link to="/tablet">进入现场端（未认证）</Link>
        </Space>
      </Card>
    </div>
  );
}
