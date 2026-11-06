import { ArrowLeftOutlined, ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Descriptions, Divider, Space, Table, Typography, type TableColumnsType } from 'antd';
import { Link, useParams } from 'react-router-dom';
import { ErrorState } from '../../components/AsyncState';
import { api } from '../../lib/api';
import { formatYuan } from '../../lib/money';
import { OrderStatusTag, formatBusinessDate, formatBusinessDateTime } from './orders/shared';
import type { OrderDetail, OrderItem } from './orders/types';
import type { PurchaseOrder } from './purchases/types';

export default function OrderDetailPage() {
  const { id = '' } = useParams();
  const query = useQuery({
    queryKey: ['order', id],
    queryFn: () => api.get<{ data: OrderDetail }>(`/orders/${id}`),
    enabled: Boolean(id),
  });
  const purchases = useQuery({
    queryKey: ['purchases', id],
    queryFn: () => api.get<{ data: PurchaseOrder[] }>(`/orders/${id}/purchase-orders`),
    enabled: Boolean(id),
  });

  const columns: TableColumnsType<OrderItem> = [
    {
      title: '产品编码',
      dataIndex: 'productCode',
      key: 'productCode',
      width: 150,
      render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
    },
    { title: '产品名称', dataIndex: 'productName', key: 'productName' },
    { title: '规格', dataIndex: 'productSpec', key: 'productSpec' },
    { title: '数量', dataIndex: 'quantity', key: 'quantity', width: 90, align: 'right' },
    {
      title: '单价',
      dataIndex: 'unitPriceCents',
      key: 'unitPriceCents',
      width: 120,
      align: 'right',
      render: (value: number) => formatYuan(value),
    },
    {
      title: '金额',
      dataIndex: 'lineAmountCents',
      key: 'lineAmountCents',
      width: 130,
      align: 'right',
      render: (value: number) => formatYuan(value),
    },
  ];

  if (query.error) {
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} />;
  }

  const order = query.data?.data;

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space wrap>
        <Link to="/admin/orders">
          <Button icon={<ArrowLeftOutlined />}>返回列表</Button>
        </Link>
        <Typography.Title level={4} style={{ margin: 0 }}>
          {order?.orderNo ?? '订单详情'}
        </Typography.Title>
        {order ? <OrderStatusTag status={order.status} /> : null}
        <Button icon={<ReloadOutlined />} onClick={() => void query.refetch()} loading={query.isFetching}>
          刷新
        </Button>
        <Link to="/admin/orders/new">
          <Button type="primary">新建订单</Button>
        </Link>
      </Space>

      <Card loading={query.isLoading}>
        {order ? (
          <>
            <Descriptions
              title="订单信息"
              bordered
              column={{ xs: 1, sm: 2, lg: 3 }}
              items={[
                { key: 'orderNo', label: '订单号', children: order.orderNo },
                { key: 'status', label: '状态', children: <OrderStatusTag status={order.status} /> },
                { key: 'dueDate', label: '交期', children: formatBusinessDate(order.dueDate) },
                { key: 'customer', label: '客户', children: `${order.customer.code} · ${order.customer.name}` },
                { key: 'contact', label: '联系人', children: order.customer.contactName ?? '—' },
                { key: 'phone', label: '联系方式', children: order.customer.phone ?? '—' },
                { key: 'createdBy', label: '创建人', children: order.createdBy?.name ?? order.createdById },
                { key: 'createdAt', label: '创建时间', children: formatBusinessDateTime(order.createdAt) },
                { key: 'remark', label: '备注', children: order.remark ?? '—' },
              ]}
            />

            <Divider titlePlacement="start">采购</Divider>
            {purchases.isLoading ? (
              <Typography.Text type="secondary">加载采购信息…</Typography.Text>
            ) : purchases.error ? (
              <Space>
                <Typography.Text type="danger">采购信息加载失败</Typography.Text>
                <Button size="small" onClick={() => void purchases.refetch()}>
                  重试
                </Button>
              </Space>
            ) : purchases.data?.data[0] ? (
              <Space wrap>
                <Typography.Text>采购单：</Typography.Text>
                <Link to={`/admin/purchase-orders/${purchases.data.data[0].id}`}>
                  {purchases.data.data[0].purchaseNo}
                </Link>
                <Typography.Text type="secondary">
                  {purchases.data.data[0].supplier.name} ·{' '}
                  {formatYuan(purchases.data.data[0].totalAmountCents)}
                </Typography.Text>
              </Space>
            ) : (
              <Space>
                <Typography.Text type="secondary">尚未创建采购单。</Typography.Text>
                <Link to={`/admin/orders/${order.id}/purchase/new`}>
                  <Button type="primary">新建采购单</Button>
                </Link>
              </Space>
            )}

            <Divider titlePlacement="start">产品明细</Divider>
            <Table<OrderItem>
              rowKey="id"
              size="small"
              columns={columns}
              dataSource={order.items}
              pagination={false}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
              <Space>
                <Typography.Text type="secondary">订单总额</Typography.Text>
                <Typography.Text strong style={{ fontSize: 20 }} data-testid="order-total">
                  {formatYuan(order.totalAmountCents)}
                </Typography.Text>
              </Space>
            </div>
            <Typography.Paragraph type="secondary" style={{ marginTop: 16, marginBottom: 0 }}>
              客户与产品字段为建单时快照，后续修改主数据不会改写本订单。
            </Typography.Paragraph>
          </>
        ) : null}
      </Card>
    </Space>
  );
}
