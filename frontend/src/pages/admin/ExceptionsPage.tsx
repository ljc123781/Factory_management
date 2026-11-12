import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Drawer,
  Input,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatBusinessDateTime } from './orders/shared';

interface ExceptionReporter {
  id: string;
  name: string;
  email: string;
  role: string;
  departmentName: string | null;
}

interface ExceptionTask {
  productName: string | null;
  processName: string | null;
  departmentName: string | null;
}

interface ExceptionRow {
  id: string;
  orderId: string;
  orderNo: string;
  customerName: string;
  productionOrderId: string | null;
  productionTask: ExceptionTask | null;
  description: string;
  reporter: ExceptionReporter;
  createdAt: string;
}

interface ExceptionList {
  data: ExceptionRow[];
  meta: { page: number; pageSize: number; total: number };
}

const ROLE_LABELS: Record<string, string> = {
  ADMIN: '管理员',
  LOGISTICS: '物流',
  PRODUCTION: '生产',
  QC: '品控',
  PACKAGING: '包装',
};

export default function ExceptionsPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [appliedSearch, setAppliedSearch] = useState('');
  const [selected, setSelected] = useState<ExceptionRow | null>(null);

  const query = useQuery({
    queryKey: ['exceptions', page, appliedSearch],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), pageSize: '20' });
      if (appliedSearch) params.set('search', appliedSearch);
      return api.get<ExceptionList>(`/tablet/exceptions?${params.toString()}`);
    },
  });

  const applySearch = () => {
    setPage(1);
    setAppliedSearch(search.trim());
  };

  return (
    <div data-testid="exceptions-page">
      <Card
        title="异常上报"
        extra={
          <Space>
            <Input
              allowClear
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              onPressEnter={applySearch}
              placeholder="订单号 / 客户 / 上报人 / 描述"
              prefix={<SearchOutlined />}
              style={{ width: 280 }}
              data-testid="exception-search"
            />
            <Button onClick={applySearch}>查询</Button>
            <Button icon={<ReloadOutlined />} onClick={() => query.refetch()} loading={query.isFetching}>
              刷新
            </Button>
          </Space>
        }
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="异常只记录现场问题，不改变订单数量、状态或生产完成量"
          description="管理员可查看全部上报；现场人员只能提交和查看自己的记录。本版本不包含处理状态、处理人和处理反馈。"
        />

        <Table<ExceptionRow>
          rowKey="id"
          loading={query.isLoading}
          dataSource={query.data?.data ?? []}
          pagination={{
            current: query.data?.meta.page ?? page,
            pageSize: query.data?.meta.pageSize ?? 20,
            total: query.data?.meta.total ?? 0,
            showSizeChanger: false,
            onChange: setPage,
          }}
          locale={{ emptyText: query.error ? '异常记录加载失败，请重试' : '暂无异常上报' }}
          columns={[
            {
              title: '上报时间',
              dataIndex: 'createdAt',
              width: 155,
              render: (value: string) => formatBusinessDateTime(value),
            },
            {
              title: '订单',
              key: 'order',
              width: 210,
              render: (_, row) => (
                <div>
                  <Typography.Link href={`/admin/orders/${row.orderId}`}>{row.orderNo}</Typography.Link>
                  <div className="secondary-text">{row.customerName}</div>
                </div>
              ),
            },
            {
              title: '关联任务',
              key: 'task',
              width: 220,
              render: (_, row) =>
                row.productionTask ? (
                  <div>
                    <div>{row.productionTask.productName}</div>
                    <div className="secondary-text">
                      {row.productionTask.processName} · {row.productionTask.departmentName}
                    </div>
                  </div>
                ) : (
                  <Tag>订单级</Tag>
                ),
            },
            {
              title: '上报人',
              key: 'reporter',
              width: 190,
              render: (_, row) => (
                <div>
                  <div>
                    {row.reporter.name} <Tag color="blue">{ROLE_LABELS[row.reporter.role] ?? row.reporter.role}</Tag>
                  </div>
                  <div className="secondary-text">
                    {row.reporter.departmentName ?? '未分配部门'} · {row.reporter.email}
                  </div>
                </div>
              ),
            },
            {
              title: '问题描述',
              dataIndex: 'description',
              ellipsis: true,
            },
            {
              title: '操作',
              key: 'action',
              width: 90,
              render: (_, row) => (
                <Button type="link" size="small" onClick={() => setSelected(row)}>
                  详情
                </Button>
              ),
            },
          ]}
        />
      </Card>

      <Drawer
        open={Boolean(selected)}
        title={selected ? `异常详情 · ${selected.orderNo}` : '异常详情'}
        width={560}
        onClose={() => setSelected(null)}
        data-testid="exception-detail"
      >
        {selected && (
          <>
            <Descriptions column={1} bordered size="small">
              <Descriptions.Item label="订单">
                <Typography.Link href={`/admin/orders/${selected.orderId}`}>{selected.orderNo}</Typography.Link>
              </Descriptions.Item>
              <Descriptions.Item label="客户">{selected.customerName}</Descriptions.Item>
              <Descriptions.Item label="关联任务">
                {selected.productionTask
                  ? `${selected.productionTask.productName} / ${selected.productionTask.processName} / ${selected.productionTask.departmentName}`
                  : '订单级异常'}
              </Descriptions.Item>
              <Descriptions.Item label="上报人">
                {selected.reporter.name}（{selected.reporter.email}）
              </Descriptions.Item>
              <Descriptions.Item label="上报部门">{selected.reporter.departmentName ?? '未分配'}</Descriptions.Item>
              <Descriptions.Item label="上报时间">{formatBusinessDateTime(selected.createdAt)}</Descriptions.Item>
            </Descriptions>
            <Typography.Title level={5} style={{ marginTop: 20 }}>
              问题描述
            </Typography.Title>
            <Typography.Paragraph style={{ whiteSpace: 'pre-wrap' }}>{selected.description}</Typography.Paragraph>
            <Alert type="warning" showIcon message="本版本只记录异常，不改变订单数量、任务完成量或状态。" />
          </>
        )}
      </Drawer>
    </div>
  );
}
