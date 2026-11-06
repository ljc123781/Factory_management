import { ArrowLeftOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Descriptions,
  Form,
  Input,
  InputNumber,
  Result,
  Row,
  Select,
  Space,
  Typography,
} from 'antd';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ErrorState } from '../../components/AsyncState';
import { ApiError, api } from '../../lib/api';
import { formatYuan, parseYuanToCents } from '../../lib/money';
import type { OrderDetail } from './orders/types';
import { OrderStatusTag } from './orders/shared';
import type { PurchaseOrder } from './purchases/types';

interface MasterOption {
  id: string;
  code: string;
  name: string;
  spec?: string;
  unit?: string | null;
}

interface PurchaseFormValues {
  supplierId: string;
  partId: string;
  quantity: number;
  unitPrice: string;
  remark?: string;
}

export default function PurchaseCreatePage() {
  const { orderId = '' } = useParams();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<PurchaseFormValues>();

  const order = useQuery({
    queryKey: ['order', orderId],
    queryFn: () => api.get<{ data: OrderDetail }>(`/orders/${orderId}`),
    enabled: Boolean(orderId),
  });
  const existing = useQuery({
    queryKey: ['purchases', orderId],
    queryFn: () => api.get<{ data: PurchaseOrder[] }>(`/orders/${orderId}/purchase-orders`),
    enabled: Boolean(orderId),
  });
  const suppliers = useQuery({
    queryKey: ['master-options', 'suppliers'],
    queryFn: () => api.get<{ data: MasterOption[] }>('/suppliers?pageSize=100'),
  });
  const parts = useQuery({
    queryKey: ['master-options', 'parts'],
    queryFn: () => api.get<{ data: MasterOption[] }>('/parts?pageSize=100'),
  });

  const quantity = Form.useWatch('quantity', form) as number | undefined;
  const unitPrice = Form.useWatch('unitPrice', form) as string | undefined;

  const mutation = useMutation({
    mutationFn: (values: PurchaseFormValues) =>
      api.post<{ data: PurchaseOrder }>(`/orders/${orderId}/purchase-orders`, {
        supplierId: values.supplierId,
        remark: values.remark?.trim() || null,
        items: [
          {
            orderItemId: order.data?.data.items[0]?.id,
            partId: values.partId,
            quantity: values.quantity,
            unitPriceCents: parseYuanToCents(values.unitPrice),
          },
        ],
      }),
    onSuccess: (result) => {
      void message.success(`采购单 ${result.data.purchaseNo} 已创建`);
      void queryClient.invalidateQueries({ queryKey: ['order', orderId] });
      void queryClient.invalidateQueries({ queryKey: ['purchases', orderId] });
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      navigate(`/admin/purchase-orders/${result.data.id}`, { replace: true });
    },
  });

  const unitPriceCents = unitPrice ? parseYuanToCents(unitPrice) : null;
  const totalCents =
    unitPriceCents !== null && typeof quantity === 'number' && quantity > 0
      ? quantity * unitPriceCents
      : null;

  if (order.error) {
    return <ErrorState error={order.error} onRetry={() => void order.refetch()} />;
  }

  const data = order.data?.data;
  const existingPurchase = existing.data?.data[0];

  if (existingPurchase) {
    return (
      <Result
        status="info"
        title="该订单已有采购单"
        subTitle={`${existingPurchase.purchaseNo} · ${formatYuan(existingPurchase.totalAmountCents)}`}
        extra={[
          <Link key="detail" to={`/admin/purchase-orders/${existingPurchase.id}`}>
            <Button type="primary">查看采购单</Button>
          </Link>,
          <Link key="order" to={`/admin/orders/${orderId}`}>
            <Button>返回订单</Button>
          </Link>,
        ]}
      />
    );
  }

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space wrap>
        <Link to={`/admin/orders/${orderId}`}>
          <Button icon={<ArrowLeftOutlined />}>返回订单</Button>
        </Link>
        <Typography.Title level={4} style={{ margin: 0 }}>
          新建采购单
        </Typography.Title>
        <Typography.Text type="secondary">一单一采购，供应商与采购价按创建时快照</Typography.Text>
      </Space>

      {data ? (
        <Card size="small">
          <Descriptions
            column={{ xs: 1, sm: 2, lg: 3 }}
            items={[
              { key: 'orderNo', label: '订单号', children: data.orderNo },
              { key: 'status', label: '订单状态', children: <OrderStatusTag status={data.status} /> },
              { key: 'customer', label: '客户', children: data.customer.name },
              {
                key: 'product',
                label: '订单产品',
                children: `${data.items[0]?.productName ?? '—'} / ${data.items[0]?.productSpec ?? '—'}`,
              },
              { key: 'ordered', label: '订单数量', children: `${data.items[0]?.quantity ?? 0}` },
              { key: 'dueDate', label: '交期', children: data.dueDate.slice(0, 10) },
            ]}
          />
        </Card>
      ) : null}

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={15}>
          <Card loading={order.isLoading}>
            <Form<PurchaseFormValues>
              form={form}
              layout="vertical"
              initialValues={{ quantity: data?.items[0]?.quantity ?? 1, unitPrice: '' }}
              onFinish={(values) => mutation.mutate(values)}
            >
              <Form.Item
                label="供应商"
                name="supplierId"
                rules={[{ required: true, message: '请选择供应商' }]}
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder="选择启用的供应商"
                  loading={suppliers.isLoading}
                  options={(suppliers.data?.data ?? []).map((supplier) => ({
                    value: supplier.id,
                    label: `${supplier.code} · ${supplier.name}`,
                  }))}
                />
              </Form.Item>

              <Form.Item
                label="采购配件"
                name="partId"
                rules={[{ required: true, message: '请选择配件' }]}
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder="选择启用的配件"
                  loading={parts.isLoading}
                  options={(parts.data?.data ?? []).map((part) => ({
                    value: part.id,
                    label: `${part.code} · ${part.name} · ${part.spec ?? ''}`,
                  }))}
                />
              </Form.Item>

              <Row gutter={16}>
                <Col xs={24} sm={10}>
                  <Form.Item
                    label="采购数量"
                    name="quantity"
                    rules={[{ required: true, message: '请输入采购数量' }]}
                  >
                    <InputNumber min={1} precision={0} style={{ width: '100%' }} />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={14}>
                  <Form.Item
                    label="采购单价（元）"
                    name="unitPrice"
                    rules={[
                      { required: true, message: '请输入采购单价' },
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
                    <Input prefix="¥" inputMode="decimal" placeholder="如 2.52" />
                  </Form.Item>
                </Col>
              </Row>

              <Form.Item label="备注" name="remark">
                <Input.TextArea rows={3} maxLength={500} showCount placeholder="可选，最多 500 字" />
              </Form.Item>

              {mutation.error ? (
                <Alert
                  type="error"
                  showIcon
                  style={{ marginBottom: 16 }}
                  message={mutation.error instanceof ApiError ? mutation.error.message : '创建失败，请稍后重试'}
                />
              ) : null}

              <Space>
                <Button type="primary" htmlType="submit" loading={mutation.isPending}>
                  创建采购单
                </Button>
                <Link to={`/admin/orders/${orderId}`}>
                  <Button>取消</Button>
                </Link>
              </Space>
            </Form>
          </Card>
        </Col>

        <Col xs={24} lg={9}>
          <Card size="small" title="采购成本预览" style={{ position: 'sticky', top: 80 }}>
            <Typography.Text type="secondary">数量 × 采购单价</Typography.Text>
            <div
              data-testid="purchase-total"
              style={{ fontSize: 30, fontWeight: 600, fontVariantNumeric: 'tabular-nums', margin: '8px 0' }}
            >
              {totalCents === null ? '—' : formatYuan(totalCents)}
            </div>
            <Typography.Text type="secondary">
              {totalCents === null
                ? '填写数量和单价后实时计算'
                : `${quantity} × ${formatYuan(unitPriceCents ?? 0)}`}
            </Typography.Text>
            <Typography.Paragraph type="secondary" style={{ marginTop: 16, marginBottom: 0 }}>
              采购价以整数分保存，并与供应商、配件描述一起生成快照；后续修改基础数据不会改写本采购单。
            </Typography.Paragraph>
          </Card>
        </Col>
      </Row>
    </Space>
  );
}
