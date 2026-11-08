import { ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Empty, Space, Steps, Tag, Timeline, Typography } from 'antd';
import { api } from '../../../lib/api';
import { formatBusinessDateTime } from './shared';

type StageState = 'PENDING' | 'ACTIVE' | 'DONE' | 'NOT_APPLICABLE';

interface Stage {
  key: string;
  label: string;
  state: StageState;
  completedAt: string | null;
  note: string | null;
}

interface OrderEvent {
  id: string;
  type: string;
  actor: { id: string; name: string; email: string; role: string } | null;
  resourceType: string;
  resourceId: string;
  quantity: number | null;
  fromStatus: string | null;
  toStatus: string | null;
  metadata: Record<string, unknown> | null;
  createdAt: string;
}

interface TimelineResponse {
  order: {
    id: string;
    orderNo: string;
    status: string;
    customerName: string;
    dueDate: string;
    createdAt: string;
  };
  events: OrderEvent[];
  stages: Stage[];
}

const EVENT_LABELS: Record<string, string> = {
  ORDER_CREATED: '订单创建',
  PURCHASE_CREATED: '采购单创建',
  ARRIVAL_RECORDED: '到货登记',
  PRODUCTION_DISPATCHED: '生产下发',
  PRODUCTION_REPORTED: '生产报工',
  QC_DISPATCHED: '质检下发',
  QC_RECORDED: '质检录入',
  QC_PASSED: '管理员放行',
  PACKING_DISPATCHED: '包装下发',
  PACKING_RECORDED: '包装登记',
  SHIPMENT_TRIGGERED: '发货触发',
  SHIPMENT_RECORDED: '发货登记',
  ORDER_COMPLETED: '订单完成',
};

function stageStatus(state: StageState): 'finish' | 'process' | 'wait' | 'error' {
  if (state === 'DONE') return 'finish';
  if (state === 'ACTIVE') return 'process';
  return 'wait';
}

function stateLabel(state: StageState): string {
  if (state === 'DONE') return '已完成';
  if (state === 'ACTIVE') return '进行中';
  if (state === 'NOT_APPLICABLE') return '不适用';
  return '待处理';
}

export default function OrderTimeline({ orderId }: { orderId: string }) {
  const query = useQuery({
    queryKey: ['order-timeline', orderId],
    queryFn: () => api.get<{ data: TimelineResponse }>(`/orders/${orderId}/timeline`),
    enabled: Boolean(orderId),
  });

  const timeline = query.data?.data;

  return (
    <Card
      title="订单时间线"
      extra={
        <Button
          icon={<ReloadOutlined />}
          onClick={() => void query.refetch()}
          loading={query.isFetching}
          size="small"
        >
          刷新
        </Button>
      }
      loading={query.isLoading}
      data-testid="order-timeline"
    >
      {query.error ? (
        <Typography.Text type="danger">时间线加载失败，请稍后重试</Typography.Text>
      ) : null}
      {timeline ? (
        <Space direction="vertical" size="large" style={{ width: '100%' }}>
          <Steps
            className="order-timeline-stages"
            direction="vertical"
            size="small"
            items={timeline.stages.map((stage) => ({
              key: stage.key,
              title: (
                <Space size={8}>
                  <span>{stage.label}</span>
                  <Tag color={stage.state === 'DONE' ? 'green' : stage.state === 'ACTIVE' ? 'blue' : 'default'}>
                    {stateLabel(stage.state)}
                  </Tag>
                </Space>
              ),
              status: stageStatus(stage.state),
              description: (
                <Space direction="vertical" size={2}>
                  {stage.note ? <Typography.Text type="secondary">{stage.note}</Typography.Text> : null}
                  {stage.completedAt ? (
                    <Typography.Text type="secondary">
                      {formatBusinessDateTime(stage.completedAt)}
                    </Typography.Text>
                  ) : null}
                </Space>
              ),
            }))}
          />

          <div>
            <Typography.Title level={5}>事件记录</Typography.Title>
            {timeline.events.length === 0 ? (
              <Empty description="暂无事件" image={Empty.PRESENTED_IMAGE_SIMPLE} />
            ) : (
              <Timeline
                items={timeline.events.map((event) => ({
                  key: event.id,
                  color: event.type === 'ORDER_COMPLETED' ? 'green' : 'blue',
                  children: (
                    <Space direction="vertical" size={2}>
                      <Space wrap>
                        <Typography.Text strong>
                          {EVENT_LABELS[event.type] ?? event.type}
                        </Typography.Text>
                        <Typography.Text code data-event-type={event.type}>
                          {event.type}
                        </Typography.Text>
                        {event.quantity !== null ? (
                          <Typography.Text type="secondary">数量 {event.quantity}</Typography.Text>
                        ) : null}
                      </Space>
                      <Typography.Text type="secondary">
                        {formatBusinessDateTime(event.createdAt)} ·{' '}
                        {event.actor ? `${event.actor.name}（${event.actor.email}）` : '系统'}
                      </Typography.Text>
                      <Typography.Text type="secondary">
                        资源 {event.resourceType} · {event.resourceId}
                      </Typography.Text>
                    </Space>
                  ),
                }))}
              />
            )}
          </div>
        </Space>
      ) : null}
    </Card>
  );
}
