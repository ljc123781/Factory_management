import { ArrowLeftOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Divider,
  Form,
  Input,
  InputNumber,
  Row,
  Select,
  Space,
  Typography,
} from 'antd';
import { Link, useNavigate } from 'react-router-dom';
import { ErrorState } from '../../components/AsyncState';
import { ApiError, api } from '../../lib/api';
import { formatYuan, parseYuanToCents } from '../../lib/money';
import type { OrderDetail } from './orders/types';

interface MasterOption {
  id: string;
  code: string;
  name: string;
  spec?: string;
}

interface MasterListResponse {
  data: MasterOption[];
}

interface CreateOrderValues {
  customerId: string;
  partId: string;
  quantity: number;
  unitPrice: string;
  dueDate: string;
  remark?: string;
}

function shanghaiDateAfter(days: number): string {
  const date = new Date(Date.now() + days * 86_400_000);
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export default function OrderCreatePage() {
  const { message } = App.useApp();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<CreateOrderValues>();

  const quantity = Form.useWatch('quantity', form) as number | undefined;
  const unitPrice = Form.useWatch('unitPrice', form) as string | undefined;

  const customers = useQuery({
    queryKey: ['master-options', 'customers'],
    queryFn: () => api.get<MasterListResponse>('/customers?pageSize=100'),
  });
  const parts = useQuery({
    queryKey: ['master-options', 'parts'],
    queryFn: () => api.get<MasterListResponse>('/parts?pageSize=100'),
  });

  const mutation = useMutation({
    mutationFn: (values: CreateOrderValues) =>
      api.post<{ data: OrderDetail }>('/orders', {
        customerId: values.customerId,
        items: [
          {
            partId: values.partId,
            quantity: values.quantity,
            unitPriceCents: parseYuanToCents(values.unitPrice),
          },
        ],
        dueDate: values.dueDate,
        remark: values.remark?.trim() || null,
      }),
    onSuccess: (result) => {
      void message.success(`订单 ${result.data.orderNo} 已创建`);
      void queryClient.invalidateQueries({ queryKey: ['orders'] });
      navigate(`/admin/orders/${result.data.id}`, { replace: true });
    },
  });

  const unitPriceCents = unitPrice ? parseYuanToCents(unitPrice) : null;
  const totalCents =
    unitPriceCents !== null &&
    typeof quantity === 'number' &&
    Number.isInteger(quantity) &&
    quantity > 0 &&
    Number.isSafeInteger(quantity * unitPriceCents)
      ? quantity * unitPriceCents
      : null;

  const optionsError = customers.error ?? parts.error;

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space>
        <Link to="/admin/orders">
          <Button icon={<ArrowLeftOutlined />}>返回列表</Button>
        </Link>
        <Typography.Title level={4} style={{ margin: 0 }}>
          新建订单
        </Typography.Title>
        <Typography.Text type="secondary">客户与产品信息按建单时生成快照</Typography.Text>
      </Space>

      {optionsError ? <ErrorState error={optionsError} onRetry={() => { void customers.refetch(); void parts.refetch(); }} /> : null}

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={15}>
          <Card>
            <Form<CreateOrderValues>
              form={form}
              layout="vertical"
              initialValues={{ quantity: 1, unitPrice: '', dueDate: shanghaiDateAfter(7), remark: '' }}
              onFinish={(values) => mutation.mutate(values)}
            >
              <Form.Item
                label="客户"
                name="customerId"
                rules={[{ required: true, message: '请选择客户' }]}
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder="选择启用的客户"
                  loading={customers.isLoading}
                  options={(customers.data?.data ?? []).map((customer) => ({
                    value: customer.id,
                    label: `${customer.code} · ${customer.name}`,
                  }))}
                />
              </Form.Item>

              <Form.Item
                label="产品"
                name="partId"
                rules={[{ required: true, message: '请选择产品' }]}
              >
                <Select
                  showSearch
                  optionFilterProp="label"
                  placeholder="选择启用的产品"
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
                    label="数量"
                    name="quantity"
                    rules={[{ required: true, message: '请输入数量' }]}
                  >
                    <InputNumber min={1} precision={0} style={{ width: '100%' }} placeholder="正整数" />
                  </Form.Item>
                </Col>
                <Col xs={24} sm={14}>
                  <Form.Item
                    label="单价（元）"
                    name="unitPrice"
                    rules={[
                      { required: true, message: '请输入单价' },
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
                    <Input prefix="¥" inputMode="decimal" placeholder="如 12.50" />
                  </Form.Item>
                </Col>
              </Row>

              <Form.Item
                label="交期"
                name="dueDate"
                rules={[
                  { required: true, message: '请选择交期' },
                  { pattern: /^\d{4}-\d{2}-\d{2}$/, message: '交期格式不正确' },
                ]}
              >
                <Input type="date" />
              </Form.Item>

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
                  创建订单
                </Button>
                <Link to="/admin/orders">
                  <Button>取消</Button>
                </Link>
              </Space>
            </Form>
          </Card>
        </Col>

        <Col xs={24} lg={9}>
          <Card size="small" title="金额预览" style={{ position: 'sticky', top: 80 }}>
            <Typography.Text type="secondary">数量 × 单价</Typography.Text>
            <div
              data-testid="order-total"
              style={{ fontSize: 30, fontWeight: 600, fontVariantNumeric: 'tabular-nums', margin: '8px 0' }}
            >
              {totalCents === null ? '—' : formatYuan(totalCents)}
            </div>
            <Typography.Text type="secondary">
              {totalCents === null
                ? '填写数量和单价后实时计算'
                : `${quantity} × ${formatYuan(unitPriceCents ?? 0)}`}
            </Typography.Text>
            <Divider />
            <Typography.Paragraph type="secondary" style={{ marginBottom: 0 }}>
              金额全程按整数分存储，避免浮点误差。提交后以服务端返回的订单号、快照与总额为准。
            </Typography.Paragraph>
          </Card>
        </Col>
      </Row>
    </Space>
  );
}
