import { DownloadOutlined, PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Card, Input, Select, Space, Table, Typography, type TableColumnsType } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { ErrorState } from '../../components/AsyncState';
import { api } from '../../lib/api';
import { formatYuan } from '../../lib/money';
import { ORDER_STATUS_OPTIONS, OrderStatusTag, formatBusinessDate } from './orders/shared';
import type { OrderListResponse, OrderStatus, OrderSummary } from './orders/types';

function readStatus(value: string | null): OrderStatus | undefined {
  return ORDER_STATUS_OPTIONS.some((option) => option.value === value)
    ? (value as OrderStatus)
    : undefined;
}

export default function OrdersPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [term, setTerm] = useState(searchParams.get('search') ?? '');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<OrderStatus | undefined>(() =>
    readStatus(searchParams.get('status')),
  );

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(term.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [term]);

  useEffect(() => {
    setPage(1);
  }, [search, status]);

  const query = useQuery({
    queryKey: ['orders', page, pageSize, search, status],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (search) params.set('search', search);
      if (status) params.set('status', status);
      return api.get<OrderListResponse>(`/orders?${params.toString()}`);
    },
  });

  const exportParams = new URLSearchParams();
  if (search) exportParams.set('search', search);
  if (status) exportParams.set('status', status);
  const exportQuery = exportParams.toString();
  const exportHref = `/api/v1/exports/orders${exportQuery ? `?${exportQuery}` : ''}`;

  const columns: TableColumnsType<OrderSummary> = [
    {
      title: '订单号',
      dataIndex: 'orderNo',
      key: 'orderNo',
      width: 190,
      render: (value: string, row) => <Link to={`/admin/orders/${row.id}`}>{value}</Link>,
    },
    { title: '客户', dataIndex: 'customerName', key: 'customerName', ellipsis: true },
    {
      title: '交期',
      dataIndex: 'dueDate',
      key: 'dueDate',
      width: 130,
      render: (value: string) => formatBusinessDate(value),
    },
    {
      title: '状态',
      dataIndex: 'status',
      key: 'status',
      width: 110,
      render: (value: OrderStatus) => <OrderStatusTag status={value} />,
    },
    {
      title: '明细',
      dataIndex: 'itemCount',
      key: 'itemCount',
      width: 70,
      align: 'right',
    },
    {
      title: '金额',
      dataIndex: 'totalAmountCents',
      key: 'totalAmountCents',
      width: 130,
      align: 'right',
      render: (value: number) => formatYuan(value),
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 170,
      render: (value: string) => formatBusinessDate(value),
    },
    {
      title: '',
      key: 'actions',
      width: 80,
      render: (_value, row) => (
        <Button type="link" size="small" onClick={() => navigate(`/admin/orders/${row.id}`)}>
          查看
        </Button>
      ),
    },
  ];

  return (
    <Card
      title={
        <Space>
          <Typography.Title level={4} style={{ margin: 0 }}>
            订单
          </Typography.Title>
          <Typography.Text type="secondary">建单、跟踪交期与状态</Typography.Text>
        </Space>
      }
      extra={
        <Space>
          <Button icon={<ReloadOutlined />} onClick={() => void query.refetch()} loading={query.isFetching}>
            刷新
          </Button>
          <Button
            icon={<DownloadOutlined />}
            href={exportHref}
            title="按当前搜索与状态导出全部匹配订单"
            data-testid="orders-export"
          >
            导出 xlsx
          </Button>
          <Link to="/admin/orders/new">
            <Button type="primary" icon={<PlusOutlined />}>
              新建订单
            </Button>
          </Link>
        </Space>
      }
    >
      <Space wrap style={{ marginBottom: 16 }}>
        <Input
          allowClear
          prefix={<SearchOutlined />}
          placeholder="搜索订单号、客户编码或名称"
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          style={{ width: 320 }}
        />
        <Select
          allowClear
          placeholder="全部状态"
          value={status}
          onChange={(value) => setStatus(value)}
          options={ORDER_STATUS_OPTIONS}
          style={{ width: 150 }}
        />
      </Space>

      {query.error ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <Table<OrderSummary>
          rowKey="id"
          size="middle"
          columns={columns}
          dataSource={query.data?.data ?? []}
          loading={query.isLoading}
          scroll={{ x: 960 }}
          locale={{ emptyText: '还没有订单，先新建一张订单' }}
          pagination={{
            current: page,
            pageSize,
            total: query.data?.pagination.total ?? 0,
            showSizeChanger: true,
            pageSizeOptions: [10, 20, 50],
            showTotal: (total) => `共 ${total} 张订单`,
            onChange: (nextPage, nextPageSize) => {
              setPage(nextPage);
              setPageSize(nextPageSize);
            },
          }}
        />
      )}
    </Card>
  );
}
