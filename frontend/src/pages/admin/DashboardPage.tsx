import { useQuery } from '@tanstack/react-query';
import { Card, Descriptions, Typography } from 'antd';
import { PageState } from '../../components/AsyncState';
import { api } from '../../lib/api';

interface Health {
  status: string;
  version: string;
  uptimeSeconds: number;
}

export default function DashboardPage() {
  const health = useQuery({
    queryKey: ['health'],
    queryFn: () => api.get<Health>('/health'),
  });

  return (
    <Card>
      <Typography.Title level={4} style={{ marginTop: 0 }}>
        看板
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        当前为骨架验证页：通过真实 API 读取后端健康状态，确认前端代理、认证凭据与错误状态链路可用。业务统计在 T30 实现。
      </Typography.Paragraph>
      <PageState loading={health.isLoading} error={health.error} onRetry={() => void health.refetch()}>
        {health.data ? (
          <Descriptions column={1} size="small" bordered>
            <Descriptions.Item label="服务状态">{health.data.status}</Descriptions.Item>
            <Descriptions.Item label="后端版本">{health.data.version}</Descriptions.Item>
            <Descriptions.Item label="运行时长">{health.data.uptimeSeconds} 秒</Descriptions.Item>
          </Descriptions>
        ) : null}
      </PageState>
    </Card>
  );
}
