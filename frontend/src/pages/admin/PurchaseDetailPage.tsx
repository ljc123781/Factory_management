import { ArrowLeftOutlined, ReloadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Descriptions, Divider, Space, Table, Tag, Typography, type TableColumnsType } from 'antd';
import { Link, useParams } from 'react-router-dom';
import { ErrorState } from '../../components/AsyncState';
import { api } from '../../lib/api';
import { formatYuan } from '../../lib/money';
import { formatBusinessDateTime } from './orders/shared';
import { PURCHASE_STATUS_LABELS, type PurchaseItem, type PurchaseOrder } from './purchases/types';

const STATUS_COLOR: Record<PurchaseOrder['status'], string> = {
  ORDERED: 'blue',
  PARTIALLY_ARRIVED: 'orange',
  ARRIVED: 'green',
};

export default function PurchaseDetailPage() {
  const { id = '' } = useParams();
  const query = useQuery({
    queryKey: ['purchase', id],
    queryFn: () => api.get<{ data: PurchaseOrder }>(`/purchase-orders/${id}`),
    enabled: Boolean(id),
  });

  const columns: TableColumnsType<PurchaseItem> = [
    {
      title: '配件编码',
      dataIndex: 'partCode',
      key: 'partCode',
      width: 150,
      render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
    },
    { title: '配件名称', dataIndex: 'partName', key: 'partName' },
    { title: '规格', dataIndex: 'partSpec', key: 'partSpec' },
    { title: '单位', dataIndex: 'partUnit', key: 'partUnit', width: 80, render: (value: string | null) => value ?? '—' },
    { title: '采购数量', dataIndex: 'quantity', key: 'quantity', width: 100, align: 'right' },
    {
      title: '采购单价',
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

  const purchase = query.data?.data;

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space wrap>
        <Link to={purchase ? `/admin/orders/${purchase.orderId}` : '/admin/orders'}>
          <Button icon={<ArrowLeftOutlined />}>返回订单</Button>
        </Link>
        <Typography.Title level={4} style={{ margin: 0 }}>
          {purchase?.purchaseNo ?? '采购单详情'}
        </Typography.Title>
        {purchase ? <Tag color={STATUS_COLOR[purchase.status]}>{PURCHASE_STATUS_LABELS[purchase.status]}</Tag> : null}
        <Button icon={<ReloadOutlined />} onClick={() => void query.refetch()} loading={query.isFetching}>
          刷新
        </Button>
      </Space>

      <Card loading={query.isLoading}>
        {purchase ? (
          <>
            <Descriptions
              title="采购信息"
              bordered
              column={{ xs: 1, sm: 2, lg: 3 }}
              items={[
                { key: 'purchaseNo', label: '采购单号', children: purchase.purchaseNo },
                {
                  key: 'order',
                  label: '关联订单',
                  children: <Link to={`/admin/orders/${purchase.orderId}`}>{purchase.order.orderNo}</Link>,
                },
                { key: 'status', label: '状态', children: PURCHASE_STATUS_LABELS[purchase.status] },
                {
                  key: 'supplier',
                  label: '供应商',
                  children: `${purchase.supplier.code} · ${purchase.supplier.name}`,
                },
                { key: 'contact', label: '联系人', children: purchase.supplier.contactName ?? '—' },
                { key: 'phone', label: '联系方式', children: purchase.supplier.phone ?? '—' },
                { key: 'createdBy', label: '创建人', children: purchase.createdBy.name },
                { key: 'createdAt', label: '创建时间', children: formatBusinessDateTime(purchase.createdAt) },
                { key: 'remark', label: '备注', children: purchase.remark ?? '—' },
              ]}
            />

            <Divider titlePlacement="start">采购明细</Divider>
            <Table<PurchaseItem>
              rowKey="id"
              size="small"
              columns={columns}
              dataSource={purchase.items}
              pagination={false}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 16 }}>
              <Space>
                <Typography.Text type="secondary">采购总额</Typography.Text>
                <Typography.Text strong style={{ fontSize: 20 }} data-testid="purchase-total">
                  {formatYuan(purchase.totalAmountCents)}
                </Typography.Text>
              </Space>
            </div>
            <Typography.Paragraph type="secondary" style={{ marginTop: 16, marginBottom: 0 }}>
              供应商与配件字段为创建时快照；到货登记将在下一阶段接入。
            </Typography.Paragraph>
          </>
        ) : null}
      </Card>
    </Space>
  );
}
