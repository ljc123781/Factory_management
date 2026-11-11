import { BellOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, Badge, Button, Card, List, Segmented, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ErrorState } from '../../components/AsyncState';
import { api } from '../../lib/api';
import { formatBusinessDateTime } from './orders/shared';

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  body: string;
  orderId: string;
  orderNo: string;
  readAt: string | null;
  createdAt: string;
}

interface NotificationListResponse {
  data: NotificationItem[];
  meta: {
    page: number;
    pageSize: number;
    total: number;
    unreadCount: number;
  };
}

export default function NotificationsPage() {
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [unreadOnly, setUnreadOnly] = useState(false);

  const query = useQuery({
    queryKey: ['notifications', page, pageSize, unreadOnly],
    queryFn: () => {
      const params = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        unreadOnly: String(unreadOnly),
      });
      return api.get<NotificationListResponse>(`/notifications?${params.toString()}`);
    },
  });

  const markRead = useMutation({
    mutationFn: (id: string) => api.post(`/notifications/${id}/read`),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['notifications'] }),
  });

  const unreadCount = query.data?.meta.unreadCount ?? 0;

  return (
    <div data-testid="notifications-page">
      <Space direction="vertical" size="middle" style={{ width: '100%' }}>
        <Card
          title={
            <Space>
              <BellOutlined />
              <span>通知</span>
            </Space>
          }
          extra={
            <Button icon={<ReloadOutlined />} onClick={() => void query.refetch()} loading={query.isFetching}>
              刷新
            </Button>
          }
        >
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            <Alert
              type="info"
              showIcon
              message="关键业务事件自动通知管理员"
              description="下单、采购、到货、生产、质检、包装、发货和订单完成都会生成持久通知；重复请求或重放不会重复生成，标记已读只影响当前账号。"
            />

            <Space wrap style={{ justifyContent: 'space-between', width: '100%' }}>
              <Space>
                <Badge count={unreadCount} showZero color={unreadCount > 0 ? 'blue' : 'default'} />
                <Typography.Text data-testid="notification-unread-count">
                  未读 {unreadCount} 条
                </Typography.Text>
              </Space>
              <Segmented
                value={unreadOnly ? 'unread' : 'all'}
                options={[
                  { label: '全部', value: 'all' },
                  { label: '仅未读', value: 'unread' },
                ]}
                onChange={(value) => {
                  setUnreadOnly(value === 'unread');
                  setPage(1);
                }}
              />
            </Space>

            {query.isError ? (
              <ErrorState error={query.error} onRetry={() => void query.refetch()} />
            ) : (
              <List
                loading={query.isLoading}
                dataSource={query.data?.data ?? []}
                locale={{ emptyText: unreadOnly ? '没有未读通知' : '暂无通知' }}
                pagination={
                  (query.data?.meta.total ?? 0) > 0
                    ? {
                        current: page,
                        pageSize,
                        total: query.data?.meta.total ?? 0,
                        showSizeChanger: true,
                        pageSizeOptions: [10, 20, 50],
                        onChange: (nextPage, nextSize) => {
                          setPage(nextPage);
                          setPageSize(nextSize);
                        },
                        showTotal: (total) => `共 ${total} 条`,
                      }
                    : false
                }
                renderItem={(item) => (
                  <List.Item
                    data-testid={`notification-row-${item.id}`}
                    actions={[
                      item.readAt ? (
                        <Tag key="read" color="default">
                          已读
                        </Tag>
                      ) : (
                        <Button
                          key="mark"
                          type="link"
                          size="small"
                          data-testid={`notification-read-${item.id}`}
                          loading={markRead.isPending && markRead.variables === item.id}
                          onClick={() => markRead.mutate(item.id)}
                        >
                          标为已读
                        </Button>
                      ),
                    ]}
                  >
                    <List.Item.Meta
                      avatar={<Badge status={item.readAt ? 'default' : 'processing'} />}
                      title={
                        <Space wrap>
                          <Typography.Text strong={!item.readAt}>{item.title}</Typography.Text>
                          {!item.readAt && <Tag color="blue">未读</Tag>}
                        </Space>
                      }
                      description={
                        <Space direction="vertical" size={2}>
                          <Typography.Text>{item.body}</Typography.Text>
                          <Typography.Text type="secondary">
                            <Link to={`/admin/orders/${item.orderId}`}>{item.orderNo}</Link>
                            {' · '}
                            {formatBusinessDateTime(item.createdAt)}
                          </Typography.Text>
                        </Space>
                      }
                    />
                  </List.Item>
                )}
              />
            )}
          </Space>
        </Card>
      </Space>
    </div>
  );
}
