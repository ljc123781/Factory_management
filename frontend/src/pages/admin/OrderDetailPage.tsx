import { ArrowLeftOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Descriptions,
  Divider,
  Form,
  Input,
  InputNumber,
  Modal,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
  type TableColumnsType,
} from 'antd';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ErrorState } from '../../components/AsyncState';
import { ApiError, api } from '../../lib/api';
import { formatYuan, parseYuanToCents } from '../../lib/money';
import { OrderStatusTag, formatBusinessDate, formatBusinessDateTime } from './orders/shared';
import type { OrderDetail, OrderItem, OrderProfit } from './orders/types';
import type { PurchaseOrder } from './purchases/types';
import type { OrderOperationSummary, ProductionTask } from './production/types';
import type { Inspection } from './inspections/types';
import type { PackingSummary } from './packing/types';
import type { ShipmentSummary } from './shipping/types';
import OrderTimeline from './orders/OrderTimeline';
import OrderAttachments from './orders/OrderAttachments';

export default function OrderDetailPage() {
  const { id = '' } = useParams();
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [dispatchOpen, setDispatchOpen] = useState(false);
  const [dispatchForm] = Form.useForm<{
    departmentId: string;
    processName: string;
    quantity: number;
    unitPrice: string;
    unitPriceVisible: boolean;
  }>();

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
  const summary = useQuery({
    queryKey: ['order-summary', id],
    queryFn: () => api.get<{ data: OrderOperationSummary }>(`/orders/${id}/operation-summary`),
    enabled: Boolean(id),
  });
  const production = useQuery({
    queryKey: ['production-orders', id],
    queryFn: () => api.get<{ data: ProductionTask[] }>(`/orders/${id}/production-orders`),
    enabled: Boolean(id),
  });
  const inspections = useQuery({
    queryKey: ['inspections', 'order', id],
    queryFn: () => api.get<{ data: Inspection[] }>(`/orders/${id}/inspections`),
    enabled: Boolean(id),
  });
  const packing = useQuery({
    queryKey: ['packing-summary', id],
    queryFn: () => api.get<{ data: PackingSummary }>(`/orders/${id}/packing-summary`),
    enabled: Boolean(id),
  });
  const shipment = useQuery({
    queryKey: ['shipment-summary', id],
    queryFn: () => api.get<{ data: ShipmentSummary }>(`/orders/${id}/shipment-summary`),
    enabled: Boolean(id),
  });
  const profit = useQuery({
    queryKey: ['order-profit', id],
    queryFn: () => api.get<{ data: OrderProfit }>(`/orders/${id}/profit`),
    enabled: Boolean(id),
  });
  const departments = useQuery({
    queryKey: ['departments', 'production-options'],
    queryFn: () =>
      api.get<{ data: Array<{ id: string; code: string; name: string; category: string }> }>(
        '/departments?pageSize=100',
      ),
    enabled: dispatchOpen,
  });

  const dispatch = useMutation({
    mutationFn: (values: {
      departmentId: string;
      processName: string;
      quantity: number;
      unitPrice: string;
      unitPriceVisible: boolean;
    }) =>
      api.post(`/orders/${id}/production-orders`, {
        orderItemId: query.data?.data.items[0]?.id,
        departmentId: values.departmentId,
        processName: values.processName,
        quantity: values.quantity,
        processUnitPriceCents: parseYuanToCents(values.unitPrice),
        unitPriceVisible: values.unitPriceVisible,
      }),
    onSuccess: () => {
      void message.success('生产任务已下发');
      setDispatchOpen(false);
      dispatchForm.resetFields();
      void queryClient.invalidateQueries({ queryKey: ['order', id] });
      void queryClient.invalidateQueries({ queryKey: ['order-summary', id] });
      void queryClient.invalidateQueries({ queryKey: ['production-orders', id] });
    },
  });

  const invalidateQuality = () => {
    void queryClient.invalidateQueries({ queryKey: ['order', id] });
    void queryClient.invalidateQueries({ queryKey: ['order-summary', id] });
    void queryClient.invalidateQueries({ queryKey: ['inspections', 'order', id] });
    void queryClient.invalidateQueries({ queryKey: ['production-orders', id] });
  };

  const dispatchInspection = useMutation({
    mutationFn: (task: ProductionTask) =>
      api.post(`/orders/${id}/inspections`, {
        productionOrderId: task.id,
        quantity: task.quantity,
      }),
    onSuccess: () => {
      void message.success('质检任务已下发');
      invalidateQuality();
    },
    onError: (error) => {
      void message.error(error instanceof ApiError ? error.message : '下发质检失败');
    },
  });

  const passInspection = useMutation({
    mutationFn: (inspectionId: string) =>
      api.post(`/inspections/${inspectionId}/decision`, { decision: 'PASS' }),
    onSuccess: () => {
      void message.success('已放行，合格数量可供包装');
      invalidateQuality();
      void queryClient.invalidateQueries({ queryKey: ['packing-summary', id] });
    },
    onError: (error) => {
      void message.error(error instanceof ApiError ? error.message : '放行失败');
    },
  });

  const dispatchPacking = useMutation({
    mutationFn: () => api.post<{ data: { orderId: string; orderNo: string; status: string } }>(
      `/orders/${id}/dispatch-packing`,
    ),
    onSuccess: () => {
      void message.success('包装任务已下发');
      void queryClient.invalidateQueries({ queryKey: ['order', id] });
      void queryClient.invalidateQueries({ queryKey: ['order-summary', id] });
      void queryClient.invalidateQueries({ queryKey: ['packing-summary', id] });
    },
    onError: (error) => {
      void message.error(error instanceof ApiError ? error.message : '下发包装失败');
    },
  });

  const triggerShipment = useMutation({
    mutationFn: () =>
      api.post<{ data: { orderId: string; orderNo: string; status: string } }>(
        `/orders/${id}/trigger-shipment`,
      ),
    onSuccess: () => {
      void message.success('发货任务已触发，物流可登记发货');
      void queryClient.invalidateQueries({ queryKey: ['order', id] });
      void queryClient.invalidateQueries({ queryKey: ['order-summary', id] });
      void queryClient.invalidateQueries({ queryKey: ['packing-summary', id] });
      void queryClient.invalidateQueries({ queryKey: ['shipment-summary', id] });
    },
    onError: (error) => {
      void message.error(error instanceof ApiError ? error.message : '触发发货失败');
    },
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
  const productionTask = production.data?.data[0];
  const inspection = inspections.data?.data[0];
  const packingInfo = packing.data?.data;
  const shipmentInfo = shipment.data?.data;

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
            <OrderTimeline orderId={order.id} />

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

            <Divider titlePlacement="start">生产</Divider>
            {production.data?.data[0] ? (
              <Space direction="vertical" size={6} style={{ width: '100%' }}>
                <Space wrap>
                  <Tag color="blue">{production.data.data[0].department.name}</Tag>
                  <Typography.Text strong>{production.data.data[0].processName}</Typography.Text>
                  <Typography.Text type="secondary">
                    完成 {production.data.data[0].completedQuantity} / {production.data.data[0].quantity}
                  </Typography.Text>
                  <Tag color={production.data.data[0].status === 'COMPLETED' ? 'green' : 'processing'}>
                    {production.data.data[0].status === 'COMPLETED'
                      ? '已完工'
                      : production.data.data[0].status === 'IN_PROGRESS'
                        ? '生产中'
                        : '待开工'}
                  </Tag>
                </Space>
                <Typography.Text type="secondary">
                  来源配件：{production.data.data[0].sourcePart?.code ?? '—'} ·{' '}
                  {production.data.data[0].sourcePart?.name ?? '—'} · 工艺单价{' '}
                  {production.data.data[0].unitPriceVisible
                    ? formatYuan(production.data.data[0].processUnitPriceCents ?? 0)
                    : '不公开'}
                </Typography.Text>
              </Space>
            ) : summary.data?.data.allowedActions.includes('DISPATCH_PRODUCTION') ? (
              <Space>
                <Typography.Text type="secondary">采购已全部到货，可下发生产。</Typography.Text>
                <Button
                  type="primary"
                  onClick={() => {
                    dispatchForm.setFieldsValue({
                      departmentId: undefined,
                      processName: '',
                      quantity: order.items[0]?.quantity ?? 1,
                      unitPrice: '',
                      unitPriceVisible: false,
                    });
                    setDispatchOpen(true);
                  }}
                >
                  下发生产
                </Button>
              </Space>
            ) : (
              <Typography.Text type="secondary">采购全部到货后可下发生产任务。</Typography.Text>
            )}

            <Divider titlePlacement="start">质检</Divider>
            {inspections.isLoading ? (
              <Typography.Text type="secondary">加载质检信息…</Typography.Text>
            ) : inspection ? (
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Space wrap>
                  <Tag color={inspection.status === 'PASSED' ? 'green' : inspection.status === 'RECORDED' ? 'gold' : 'blue'}>
                    {inspection.status === 'PASSED' ? '已放行' : inspection.status === 'RECORDED' ? '待管理员决策' : '待品控录入'}
                  </Tag>
                  <Typography.Text>检验量 {inspection.quantity} 件</Typography.Text>
                  {inspection.result ? (
                    <Typography.Text type="secondary">
                      合格 {inspection.result.qualifiedQuantity} · 不合格 {inspection.result.unqualifiedQuantity} · 录入人{' '}
                      {inspection.result.recordedBy.name}
                    </Typography.Text>
                  ) : (
                    <Typography.Text type="secondary">品控尚未录入检验结果</Typography.Text>
                  )}
                  {inspection.status === 'PASSED' ? (
                    <Typography.Text strong>已放行 {inspection.passedQuantity} 件，可供给包装</Typography.Text>
                  ) : null}
                </Space>
                {inspection.status === 'RECORDED' ? (
                  <Button
                    type="primary"
                    loading={passInspection.isPending}
                    onClick={() => passInspection.mutate(inspection.id)}
                  >
                    管理员确认放行（PASS）
                  </Button>
                ) : null}
              </Space>
            ) : summary.data?.data.allowedActions.includes('DISPATCH_QC') && productionTask ? (
              <Space>
                <Typography.Text type="secondary">
                  生产已全部完成，可下发质检；仅品控录入后由管理员放行。
                </Typography.Text>
                <Button
                  type="primary"
                  loading={dispatchInspection.isPending}
                  onClick={() => dispatchInspection.mutate(productionTask)}
                >
                  下发质检
                </Button>
              </Space>
            ) : (
              <Typography.Text type="secondary">生产任务全部完成后可下发质检。</Typography.Text>
            )}

            <Divider titlePlacement="start">包装</Divider>
            {packing.isLoading ? (
              <Typography.Text type="secondary">加载包装信息…</Typography.Text>
            ) : packingInfo && (packingInfo.passedQuantity > 0 || packingInfo.records.length > 0) ? (
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Space wrap>
                  <Tag color={packingInfo.remainingQuantity === 0 && packingInfo.packedQuantity > 0 ? 'green' : 'blue'}>
                    {packingInfo.remainingQuantity === 0 && packingInfo.packedQuantity > 0 ? '已包装' : '包装中'}
                  </Tag>
                  <Typography.Text>已放行 {packingInfo.passedQuantity} 件</Typography.Text>
                  <Typography.Text>已包装 {packingInfo.packedQuantity} 件</Typography.Text>
                  <Typography.Text strong>剩余 {packingInfo.remainingQuantity} 件</Typography.Text>
                  {summary.data?.data.allowedActions.includes('DISPATCH_PACKING') ? (
                    <Button
                      type="primary"
                      loading={dispatchPacking.isPending}
                      onClick={() => dispatchPacking.mutate()}
                    >
                      下发包装
                    </Button>
                  ) : null}
                </Space>
                {packingInfo.records.length > 0 ? (
                  <Table
                    rowKey="id"
                    size="small"
                    pagination={false}
                    scroll={{ x: 640 }}
                    dataSource={packingInfo.records}
                    columns={[
                      { title: '包装时间', dataIndex: 'packedAt', key: 'packedAt', render: (value: string) => formatBusinessDateTime(value) },
                      { title: '数量', dataIndex: 'quantity', key: 'quantity', width: 100, align: 'right' },
                      { title: '操作人', key: 'packedBy', render: (_value, record) => record.packedBy.name },
                      { title: '备注', dataIndex: 'remark', key: 'remark', render: (value: string | null) => value ?? '—' },
                    ]}
                  />
                ) : null}
                <Typography.Text type="secondary">
                  包装数量不得超过已放行未包装数量；后台与现场使用同一累计值。
                </Typography.Text>
              </Space>
            ) : (
              <Typography.Text type="secondary">质检放行后可下发包装任务。</Typography.Text>
            )}

            <Divider titlePlacement="start">发货</Divider>
            {shipment.isLoading ? (
              <Typography.Text type="secondary">加载发货信息…</Typography.Text>
            ) : shipmentInfo &&
              (shipmentInfo.packedQuantity > 0 || shipmentInfo.records.length > 0) ? (
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Space wrap>
                  <Tag
                    color={
                      order.status === 'COMPLETED'
                        ? 'green'
                        : order.status === 'SHIPPING'
                          ? 'blue'
                          : 'orange'
                    }
                  >
                    {order.status === 'COMPLETED'
                      ? '已完成'
                      : order.status === 'SHIPPING'
                        ? '已触发发货'
                        : '待触发发货'}
                  </Tag>
                  <Typography.Text>应交 {shipmentInfo.orderedQuantity} 件</Typography.Text>
                  <Typography.Text>已包装 {shipmentInfo.packedQuantity} 件</Typography.Text>
                  <Typography.Text>已发货 {shipmentInfo.shippedQuantity} 件</Typography.Text>
                  <Typography.Text strong>
                    可发 {shipmentInfo.remainingQuantity} 件
                  </Typography.Text>
                  {summary.data?.data.allowedActions.includes('TRIGGER_SHIPMENT') ? (
                    <Button
                      type="primary"
                      loading={triggerShipment.isPending}
                      onClick={() => triggerShipment.mutate()}
                    >
                      触发发货
                    </Button>
                  ) : null}
                </Space>
                {shipmentInfo.records.length > 0 ? (
                  <Table
                    rowKey="id"
                    size="small"
                    pagination={false}
                    scroll={{ x: 640 }}
                    dataSource={shipmentInfo.records}
                    columns={[
                      {
                        title: '发货时间',
                        dataIndex: 'shippedAt',
                        key: 'shippedAt',
                        render: (value: string) => formatBusinessDateTime(value),
                      },
                      { title: '数量', dataIndex: 'quantity', key: 'quantity', width: 100, align: 'right' },
                      { title: '操作人', key: 'shippedBy', render: (_value, record) => record.shippedBy.name },
                      { title: '备注', dataIndex: 'remark', key: 'remark', render: (value: string | null) => value ?? '—' },
                    ]}
                  />
                ) : null}
                <Typography.Text type="secondary">
                  发货数量不得超过“已包装未发货”与“应交未发货”两者的较小值；足量后订单自动完成。
                </Typography.Text>
              </Space>
            ) : (
              <Typography.Text type="secondary">包装完成并触发发货后，物流即可登记发货。</Typography.Text>
            )}

            <Divider titlePlacement="start">利润</Divider>
            {profit.isLoading ? (
              <Typography.Text type="secondary">加载利润…</Typography.Text>
            ) : profit.error ? (
              <Space>
                <Typography.Text type="danger">利润加载失败</Typography.Text>
                <Button size="small" onClick={() => void profit.refetch()}>
                  重试
                </Button>
              </Space>
            ) : profit.data ? (
              <div data-testid="order-profit">
                <Descriptions
                  bordered
                  size="small"
                  column={{ xs: 1, sm: 2, lg: 3 }}
                  items={[
                    {
                      key: 'sales',
                      label: '销售额',
                      children: <span data-testid="profit-sales">{formatYuan(profit.data.data.salesCents)}</span>,
                    },
                    {
                      key: 'purchase',
                      label: '采购成本',
                      children: <span data-testid="profit-purchase">{formatYuan(profit.data.data.purchaseCents)}</span>,
                    },
                    {
                      key: 'production',
                      label: '生产成本',
                      children: (
                        <span data-testid="profit-production">{formatYuan(profit.data.data.productionCents)}</span>
                      ),
                    },
                    {
                      key: 'gross',
                      label: '订单毛利',
                      children: (
                        <Typography.Text
                          data-testid="profit-gross"
                          strong
                          type={profit.data.data.grossProfitCents < 0 ? 'danger' : undefined}
                        >
                          {formatYuan(profit.data.data.grossProfitCents)}
                        </Typography.Text>
                      ),
                    },
                    {
                      key: 'margin',
                      label: '毛利率',
                      children: (
                        <span data-testid="profit-margin">
                          {profit.data.data.grossMarginPercent.toFixed(2)}%
                        </span>
                      ),
                    },
                    {
                      key: 'calculatedAt',
                      label: '计算时间',
                      children: formatBusinessDateTime(profit.data.data.calculatedAt),
                    },
                  ]}
                />
                <Alert
                  style={{ marginTop: 12 }}
                  type="info"
                  showIcon
                  message={profit.data.data.disclaimer}
                  description="销售额取订单明细快照；采购成本取采购明细；生产成本取已报工数量 × 工序单价。金额全程按整数分聚合。"
                />
              </div>
            ) : null}

            <div style={{ marginTop: 16 }}>
              <OrderAttachments orderId={order.id} />
            </div>

            <Divider titlePlacement="start">产品明细</Divider>
            <Table<OrderItem>
              rowKey="id"
              size="small"
              columns={columns}
              dataSource={order.items}
              pagination={false}
              scroll={{ x: 760 }}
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

      <Modal
        title="下发生产任务"
        open={dispatchOpen}
        onCancel={() => setDispatchOpen(false)}
        onOk={() => dispatchForm.submit()}
        okText="确认下发"
        confirmLoading={dispatch.isPending}
        destroyOnHidden
      >
        {dispatch.error ? (
          <Alert
            type="error"
            showIcon
            style={{ marginBottom: 16 }}
            message={dispatch.error instanceof ApiError ? dispatch.error.message : '下发失败，请稍后重试'}
          />
        ) : null}
        <Form
          form={dispatchForm}
          layout="vertical"
          onFinish={(values) => dispatch.mutate(values)}
        >
          <Form.Item
            label="生产部门"
            name="departmentId"
            rules={[{ required: true, message: '请选择生产部门' }]}
          >
            <Select
              placeholder="选择生产部门"
              loading={departments.isLoading}
              options={(departments.data?.data ?? [])
                .filter((department) => department.category === 'PRODUCTION')
                .map((department) => ({
                  value: department.id,
                  label: `${department.code} · ${department.name}`,
                }))}
            />
          </Form.Item>
          <Form.Item
            label="工艺名称"
            name="processName"
            rules={[{ required: true, message: '请输入工艺名称' }]}
          >
            <Input maxLength={60} placeholder="如 车削 / 装配" />
          </Form.Item>
          <Form.Item label="生产数量" name="quantity">
            <InputNumber min={1} precision={0} disabled style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            label="工艺单价（元）"
            name="unitPrice"
            rules={[
              { required: true, message: '请输入工艺单价' },
              {
                validator: (_rule, value: string) => {
                  if (parseYuanToCents(String(value ?? '')) === null) {
                    return Promise.reject(new Error('请输入合法金额，最多两位小数'));
                  }
                  return Promise.resolve();
                },
              },
            ]}
          >
            <Input prefix="¥" inputMode="decimal" placeholder="如 1.20" />
          </Form.Item>
          <Form.Item
            label="向生产端展示工艺单价"
            name="unitPriceVisible"
            valuePropName="checked"
          >
            <Switch />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
