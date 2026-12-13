import { LockOutlined, UserOutlined } from '@ant-design/icons';
import { Alert, Button, Card, Divider, Form, Input, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthProvider';
import { SessionLoading } from '../auth/guards';
import { canAccessPath, homePath, ROLE_LABELS } from '../auth/roles';
import type { LoginInput, Role } from '../auth/types';
import { ApiError } from '../lib/api';

const DEMO_ACCOUNTS: Array<{ role: Role; email: string; note: string }> = [
  { role: 'ADMIN', email: 'admin@factory.local', note: '全部部门 / 成本可见' },
  { role: 'LOGISTICS', email: 'logistics@factory.local', note: '物流部' },
  { role: 'PRODUCTION', email: 'pro-a@factory.local', note: '生产一部' },
  { role: 'QC', email: 'qc@factory.local', note: '品控部' },
  { role: 'PACKAGING', email: 'pack@factory.local', note: '包装部' },
];

// Demo shortcuts are opt-in at build time. Production builds do not render
// account emails or pre-fill credentials.
const DEMO_MODE = import.meta.env.VITE_DEMO_MODE === 'true';

export default function LoginPage() {
  const { user, isLoading, login } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [form] = Form.useForm<LoginInput>();
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (isLoading) return <SessionLoading />;
  if (user) return <Navigate to={homePath(user.role)} replace />;

  const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;

  const handleSubmit = async (values: LoginInput) => {
    setError(null);
    setSubmitting(true);
    try {
      const result = await login({ email: values.email.trim(), password: values.password });
      const target = from && canAccessPath(result.user.role, from) ? from : homePath(result.user.role);
      navigate(target, { replace: true });
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : '登录失败，请稍后重试');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      <Card className="login-card" styles={{ body: { padding: 0 } }}>
        <div className="login-grid">
          <section className="login-brand">
            <div>
              <Typography.Title level={2} style={{ color: '#fff', marginTop: 0 }}>
                工厂业务协同系统
              </Typography.Title>
              <Typography.Paragraph style={{ color: 'rgba(255,255,255,.82)' }}>
                订单、采购、到货、生产、质检、包装、发货在同一套数据上流转。
              </Typography.Paragraph>
            </div>
            {DEMO_MODE ? (
              <div>
                <Typography.Text style={{ color: 'rgba(255,255,255,.65)' }}>
                  演示账号（密码见 README；仅演示构建显示）
                </Typography.Text>
                <div style={{ marginTop: 12, display: 'grid', gap: 8 }}>
                  {DEMO_ACCOUNTS.map((account) => (
                    <button
                      key={account.email}
                      type="button"
                      className="demo-account"
                      onClick={() => {
                        form.setFieldsValue({ email: account.email });
                        setError(null);
                      }}
                    >
                      <span>
                        <Tag color="blue" style={{ marginInlineEnd: 8 }}>
                          {ROLE_LABELS[account.role]}
                        </Tag>
                        {account.email}
                      </span>
                      <span style={{ color: 'rgba(255,255,255,.55)', fontSize: 12 }}>{account.note}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div />
            )}
          </section>

          <section className="login-form">
            <Typography.Title level={4} style={{ marginTop: 0 }}>
              登录
            </Typography.Title>
            <Typography.Paragraph type="secondary">
              五类角色使用各自账号登录；切换身份请先退出，系统不会沿用上一个人的缓存数据。
            </Typography.Paragraph>

            {error ? <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} /> : null}

            <Form<LoginInput>
              form={form}
              layout="vertical"
              requiredMark={false}
              initialValues={DEMO_MODE ? { email: 'admin@factory.local' } : undefined}
              onFinish={handleSubmit}
            >
              <Form.Item
                name="email"
                label="邮箱"
                rules={[
                  { required: true, message: '请输入邮箱' },
                  { type: 'email', message: '邮箱格式不正确' },
                ]}
              >
                <Input size="large" prefix={<UserOutlined />} autoComplete="username" placeholder="name@factory.local" />
              </Form.Item>
              <Form.Item name="password" label="密码" rules={[{ required: true, message: '请输入密码' }]}>
                <Input.Password
                  size="large"
                  prefix={<LockOutlined />}
                  autoComplete="current-password"
                  placeholder="请输入密码"
                />
              </Form.Item>
              <Button type="primary" htmlType="submit" size="large" block loading={submitting}>
                登录
              </Button>
            </Form>

            <Divider plain style={{ marginBlock: 20 }}>
              说明
            </Divider>
            <Space direction="vertical" size={4} style={{ color: '#888', fontSize: 12 }}>
              <span>登录状态保存在 HttpOnly Cookie 中，刷新页面仍有效。</span>
              <span>停用账号或调整角色后，下一次请求即失效。</span>
              <span>现场端与管理端共用同一套认证。</span>
            </Space>
          </section>
        </div>
      </Card>
    </div>
  );
}
