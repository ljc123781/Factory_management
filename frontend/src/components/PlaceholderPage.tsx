import { Card, Typography } from 'antd';

export default function PlaceholderPage({ title, task }: { title: string; task: string }) {
  return (
    <Card>
      <Typography.Title level={4} style={{ marginTop: 0 }}>
        {title}
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        页面骨架已就绪，业务功能将在 {task} 实现。此页不提供假数据。
      </Typography.Paragraph>
    </Card>
  );
}
