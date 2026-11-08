import { ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Drawer,
  Form,
  Input,
  InputNumber,
  Modal,
  Segmented,
  Space,
  Table,
  Tag,
  Typography,
  type TableColumnsType,
} from 'antd';
import { useEffect, useState } from 'react';
import { ApiError, api } from '../../lib/api';

type Kind = 'parts' | 'products';

interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

interface PageResponse<T> {
  data: T[];
  pagination: Pagination;
}

interface PartRow {
  inventoryId: string | null;
  partId: string;
  partCode: string;
  partName: string;
  partSpec: string;
  unit: string | null;
  quantity: number;
  version: number;
  updatedAt: string | null;
}

interface ProductRow {
  inventoryId: string;
  productKey: string;
  productName: string;
  productSpec: string;
  quantity: number;
  version: number;
  sourceOrder: { id: string; orderNo: string } | null;
  updatedAt: string;
}

interface InventoryLog {
  id: string;
  before: number;
  delta: number;
  after: number;
  reason: string;
  sourceOrderId: string | null;
  idempotencyKey: string | null;
  createdAt: string;
  actor: { id: string; name: string; email: string };
}

const formatter = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium', timeStyle: 'short' });

function formatTime(value: string | null) {
  return value ? formatter.format(new Date(value)) : '—';
}

export default function InventoryPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [kind, setKind] = useState<Kind>('parts');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [term, setTerm] = useState('');
  const [search, setSearch] = useState('');
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustTarget, setAdjustTarget] = useState<PartRow | null>(null);
  const [newProduct, setNewProduct] = useState(false);
  const [logTarget, setLogTarget] = useState<{ id: string; title: string } | null>(null);
  const [form] = Form.useForm<{ delta: number; reason: string; productName?: string; productSpec?: string }>();

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(term.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [term]);

  useEffect(() => {
    setPage(1);
  }, [search, kind]);

  const query = useQuery({
    queryKey: ['inventory', kind, page, pageSize, search],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (search) params.set('search', search);
      return api.get<PageResponse<PartRow | ProductRow>>(`/inventory/${kind}?${params.toString()}`);
    },
  });

  const logs = useQuery({
    queryKey: ['inventory-logs', logTarget?.id],
    queryFn: () =>
      api.get<PageResponse<InventoryLog>>(
        `/inventory/${kind}/${logTarget?.id}/logs?page=1&pageSize=50`,
      ),
    enabled: Boolean(logTarget?.id),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['inventory', kind] });
    void queryClient.invalidateQueries({ queryKey: ['inventory-logs'] });
  };

  const adjust = useMutation({
    mutationFn: (values: { delta: number; reason: string; productName?: string; productSpec?: string }) => {
      const headers = { 'idempotency-key': crypto.randomUUID() };
      if (kind === 'parts') {
        const target = adjustTarget;
        if (!target) throw new Error('缺少配件');
        return api.post('/inventory/parts/adjust', { partId: target.partId, delta: values.delta, reason: values.reason }, headers);
      }
      if (newProduct) {
        return api.post(
          '/inventory/products/adjust',
          {
            productName: values.productName,
            productSpec: values.productSpec ?? '',
            delta: values.delta,
            reason: values.reason,
          },
          headers,
        );
      }
      return api.post(
        '/inventory/products/adjust',
        { productKey: (adjustTarget as unknown as ProductRow).productKey, delta: values.delta, reason: values.reason },
        headers,
      );
    },
    onSuccess: () => {
      message.success('库存已更新');
      setAdjustOpen(false);
      setAdjustTarget(null);
      setNewProduct(false);
      form.resetFields();
      invalidate();
    },
    onError: (error) => {
      message.error(error instanceof ApiError ? error.message : '库存调整失败，请重试');
    },
  });

  const openPartAdjust = (row: PartRow) => {
    setAdjustTarget(row);
    setNewProduct(false);
    form.resetFields();
    form.setFieldsValue({ delta: 0, reason: '' });
    setAdjustOpen(true);
  };

  const openProductAdjust = (row: ProductRow) => {
    setAdjustTarget(row as unknown as PartRow);
    setNewProduct(false);
    form.resetFields();
    form.setFieldsValue({ delta: 0, reason: '' });
    setAdjustOpen(true);
  };

  const openNewProduct = () => {
    setAdjustTarget(null);
    setNewProduct(true);
    form.resetFields();
    form.setFieldsValue({ delta: 0, reason: '' });
    setAdjustOpen(true);
  };

  const isParts = kind === 'parts';

  const partColumns: TableColumnsType<PartRow> = [
    { title: '配件编码', dataIndex: 'partCode', width: 150, render: (value: string) => <Typography.Text code>{value}</Typography.Text> },
    { title: '配件名称', dataIndex: 'partName', width: 220 },
    { title: '规格', dataIndex: 'partSpec', width: 170 },
    { title: '单位', dataIndex: 'unit', width: 80, render: (value: string | null) => value || '—' },
    {
      title: '库存数量',
      dataIndex: 'quantity',
      width: 120,
      render: (value: number) => <Typography.Text strong>{value}</Typography.Text>,
    },
    { title: '更新时间', dataIndex: 'updatedAt', width: 180, render: (value: string | null) => formatTime(value) },
    {
      title: '操作',
      key: 'actions',
      width: 180,
      render: (_, row) => (
        <Space>
          <Button size="small" onClick={() => openPartAdjust(row)}>
            调整
          </Button>
          <Button size="small" disabled={!row.inventoryId} onClick={() => row.inventoryId && setLogTarget({ id: row.inventoryId, title: `${row.partName} · 库存流水` })}>
            流水
          </Button>
        </Space>
      ),
    },
  ];

  const productColumns: TableColumnsType<ProductRow> = [
    { title: '产品名称', dataIndex: 'productName', width: 220 },
    { title: '规格', dataIndex: 'productSpec', width: 160, render: (value: string) => value || '—' },
    { title: '产品标识', dataIndex: 'productKey', width: 220, render: (value: string) => <Typography.Text code>{value}</Typography.Text> },
    {
      title: '库存数量',
      dataIndex: 'quantity',
      width: 120,
      render: (value: number) => <Typography.Text strong>{value}</Typography.Text>,
    },
    {
      title: '来源订单',
      dataIndex: 'sourceOrder',
      width: 180,
      render: (value: ProductRow['sourceOrder']) => (value ? <Typography.Text code>{value.orderNo}</Typography.Text> : '—'),
    },
    { title: '更新时间', dataIndex: 'updatedAt', width: 180, render: (value: string) => formatTime(value) },
    {
      title: '操作',
      key: 'actions',
      width: 150,
      render: (_, row) => (
        <Space>
          <Button size="small" onClick={() => openProductAdjust(row)}>
            调整
          </Button>
          <Button size="small" onClick={() => setLogTarget({ id: row.inventoryId, title: `${row.productName} · 库存流水` })}>
            流水
          </Button>
        </Space>
      ),
    },
  ];

  const logColumns: TableColumnsType<InventoryLog> = [
    { title: '时间', dataIndex: 'createdAt', width: 180, render: (value: string) => formatTime(value) },
    { title: '调整前', dataIndex: 'before', width: 90 },
    { title: '变动', dataIndex: 'delta', width: 90, render: (value: number) => <Tag color={value > 0 ? 'green' : 'orange'}>{value > 0 ? `+${value}` : value}</Tag> },
    { title: '调整后', dataIndex: 'after', width: 90 },
    { title: '原因', dataIndex: 'reason', width: 220 },
    { title: '操作人', key: 'actor', width: 200, render: (_, row) => `${row.actor.name}（${row.actor.email}）` },
  ];

  const data = (query.data?.data ?? []) as PartRow[] | ProductRow[];

  return (
    <div data-testid="inventory-page">
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <Card
          title="库存"
          extra={
            <Space>
              <Input
                data-testid="inventory-search"
                allowClear
                prefix={<SearchOutlined />}
                placeholder="搜索名称 / 规格 / 编码"
                value={term}
                onChange={(event) => setTerm(event.target.value)}
                style={{ width: 240 }}
              />
              <Button icon={<ReloadOutlined />} onClick={() => void query.refetch()}>
                刷新
              </Button>
              {!isParts && (
                <Button type="primary" onClick={openNewProduct}>
                  新建成品库存
                </Button>
              )}
            </Space>
          }
        >
          <Alert
            type="info"
            showIcon
            style={{ marginBottom: 16 }}
            message="库存由管理员手工维护，不随到货、生产、包装或发货自动变化"
            description="每次增减都必须填写原因并携带幂等键；数量不能为负。配件库存首次建立只允许正数，成品库存以产品名称与规格形成稳定标识。"
          />
          <Segmented
            data-testid="inventory-kind"
            value={kind}
            onChange={(value) => setKind(value as Kind)}
            options={[
              { label: '配件库存', value: 'parts' },
              { label: '成品库存', value: 'products' },
            ]}
            style={{ marginBottom: 16 }}
          />
          {query.isError && (
            <Alert
              type="error"
              showIcon
              style={{ marginBottom: 16 }}
              message="库存加载失败"
              description={query.error instanceof ApiError ? query.error.message : '请稍后重试'}
            />
          )}
          <Table
            rowKey={isParts ? 'partId' : 'inventoryId'}
            loading={query.isLoading}
            dataSource={data}
            columns={(isParts ? partColumns : productColumns) as TableColumnsType<PartRow | ProductRow>}
            pagination={{
              current: page,
              pageSize,
              total: query.data?.pagination.total ?? 0,
              showSizeChanger: true,
              onChange: (nextPage, nextSize) => {
                setPage(nextPage);
                setPageSize(nextSize);
              },
            }}
            scroll={{ x: 1000 }}
          />
        </Card>
      </Space>

      <Modal
        data-testid="inventory-adjust-modal"
        title={isParts ? `调整配件库存${adjustTarget ? ` · ${(adjustTarget as PartRow).partName}` : ''}` : newProduct ? '新建成品库存' : `调整成品库存${adjustTarget ? ` · ${(adjustTarget as unknown as ProductRow).productName}` : ''}`}
        open={adjustOpen}
        onCancel={() => setAdjustOpen(false)}
        onOk={() => form.submit()}
        okText="确认调整"
        confirmLoading={adjust.isPending}
        destroyOnHidden
      >
        <Form form={form} layout="vertical" onFinish={(values) => adjust.mutate(values)}>
          {!isParts && newProduct && (
            <>
              <Form.Item name="productName" label="产品名称" rules={[{ required: true, message: '请输入产品名称' }]}>
                <Input maxLength={120} placeholder="如：A04 成品" />
              </Form.Item>
              <Form.Item name="productSpec" label="规格">
                <Input maxLength={120} placeholder="如：标准规格" />
              </Form.Item>
            </>
          )}
          <Form.Item
            name="delta"
            label="调整数量（正数入库，负数出库）"
            rules={[
              { required: true, message: '请输入调整数量' },
              {
                validator: (_, value: number | null) =>
                  value === null || value === undefined || value === 0
                    ? Promise.reject(new Error('调整数量不能为 0'))
                    : Promise.resolve(),
              },
            ]}
          >
            <InputNumber style={{ width: '100%' }} precision={0} step={1} />
          </Form.Item>
          <Form.Item name="reason" label="调整原因" rules={[{ required: true, message: '请输入调整原因' }, { max: 200 }]}>
            <Input.TextArea maxLength={200} showCount rows={3} placeholder="如：月度盘点、样品领用" />
          </Form.Item>
        </Form>
      </Modal>

      <Drawer
        data-testid="inventory-logs-drawer"
        title={logTarget?.title ?? '库存流水'}
        open={Boolean(logTarget)}
        onClose={() => setLogTarget(null)}
        width={760}
      >
        {logs.isError && <Alert type="error" showIcon message="流水加载失败" style={{ marginBottom: 16 }} />}
        <Table
          rowKey="id"
          loading={logs.isLoading}
          dataSource={logs.data?.data ?? []}
          columns={logColumns}
          pagination={false}
          size="small"
        />
      </Drawer>
    </div>
  );
}
