import { ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Descriptions,
  Form,
  Input,
  message,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { useAuth } from '../../auth/AuthProvider';
import { formatBusinessDateTime } from '../admin/orders/shared';

interface OptionTask {
  id: string;
  productName: string;
  processName: string;
  departmentName: string;
  status: string;
  quantity: number;
  completedQuantity: number;
}

interface OrderOption {
  id: string;
  orderNo: string;
  customerName: string;
  status: string;
  productName: string | null;
  productSpec: string | null;
  quantity: number | null;
  productionTask: OptionTask | null;
}

interface MyReport {
  id: string;
  orderNo: string;
  customerName: string;
  productionTask: { productName: string | null; processName: string | null; departmentName: string | null } | null;
  description: string;
  createdAt: string;
}

interface MyReports {
  data: MyReport[];
  meta: { page: number; pageSize: number; total: number };
}

const TASK_STATUS: Record<string, string> = {
  PENDING: '待开工',
  IN_PROGRESS: '进行中',
  COMPLETED: '已完成',
};

export default function TabletExceptionsPage() {
  const { user } = useAuth();
  const [form] = Form.useForm();
  const queryClient = useQueryClient();
  const [page, setPage] = useState(1);
  const [submitting, setSubmitting] = useState(false);
  const orderId = Form.useWatch('orderId', form) as string | undefined;

  const options = useQuery({
    queryKey: ['exception-options'],
    queryFn: () => api.get<{ data: OrderOption[] }>('/tablet/exceptions/options'),
  });

  const reports = useQuery({
    queryKey: ['my-exceptions', page],
    queryFn: () =>
      api.get<MyReports>(`/tablet/exceptions?page=${page}&pageSize=10`),
  });

  const selected = options.data?.data.find((row) => row.id === orderId);

  const submit = useMutation({
    mutationFn: async (values: { orderId: string; description: string }) => {
      const task = options.data?.data.find((row) => row.id === values.orderId)?.productionTask;
      return api.post<{ data: MyReport }>('/tablet/exceptions', {
        orderId: values.orderId,
        description: values.description,
        ...(user?.role === 'PRODUCTION' && task ? { productionOrderId: task.id } : {}),
      });
    },
    onSuccess: async () => {
      message.success('异常已上报，管理员可在后台查看');
      form.resetFields();
      setPage(1);
      await queryClient.invalidateQueries({ queryKey: ['my-exceptions'] });
    },
    onError: (error) => {
      message.error(error instanceof ApiError ? error.message : '上报失败，请稍后重试');
    },
  });

  const handleSubmit = async (values: { orderId: string; description: string }) => {
    setSubmitting(true);
    try {
      await submit.mutateAsync(values);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div data-testid="exception-report-page" style={{ maxWidth: 1400, margin: '0 auto' }}>
      <Card
        title="异常上报"
        extra={
          <Button
            icon={<ReloadOutlined />}
            onClick={() => {
              options.refetch();
              reports.refetch();
            }}
            loading={options.isFetching || reports.isFetching}
          >
            刷新
          </Button>
        }
      >
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          message="异常上报只记录问题，不改变订单数量、任务完成量或状态"
          description="请选择订单；生产人员会自动关联本部门的生产任务。跨部门任务会被服务端拒绝。"
        />

        <Form form={form} layout="vertical" onFinish={handleSubmit}>
          <Form.Item
            name="orderId"
            label="关联订单"
            rules={[{ required: true, message: '请选择订单' }]}
          >
            <Select
              id="exception-order"
              showSearch
              optionFilterProp="label"
              placeholder="搜索订单号或客户"
              loading={options.isLoading}
              options={(options.data?.data ?? []).map((row) => ({
                value: row.id,
                label: `${row.orderNo} · ${row.customerName}${row.productName ? ` · ${row.productName}` : ''}`,
              }))}
            />
          </Form.Item>

          {selected?.productionTask && (
            <Descriptions
              size="small"
              bordered
              column={2}
              style={{ marginBottom: 16 }}
              data-testid="exception-task"
            >
              <Descriptions.Item label="生产任务">
                {selected.productionTask.productName}
              </Descriptions.Item>
              <Descriptions.Item label="工序">
                {selected.productionTask.processName}
              </Descriptions.Item>
              <Descriptions.Item label="生产部门">
                {selected.productionTask.departmentName}
              </Descriptions.Item>
              <Descriptions.Item label="任务进度">
                {selected.productionTask.completedQuantity} / {selected.productionTask.quantity} 件（
                {TASK_STATUS[selected.productionTask.status] ?? selected.productionTask.status}）
              </Descriptions.Item>
            </Descriptions>
          )}

          <Form.Item
            name="description"
            label="问题描述"
            rules={[
              { required: true, message: '请填写问题描述' },
              { min: 5, whitespace: true, message: '请至少填写 5 个字' },
              { max: 1000, message: '最多 1000 个字' },
            ]}
          >
            <Input.TextArea
              id="exception-description"
              rows={4}
              maxLength={1000}
              showCount
              placeholder="例如：来料尺寸偏差，无法装夹；已暂停该任务并隔离物料。"
            />
          </Form.Item>

          <Space>
            <Button
              type="primary"
              htmlType="submit"
              loading={submitting}
              data-testid="exception-submit"
            >
              提交异常
            </Button>
            <Typography.Text type="secondary">提交后不可修改；本版本不包含处理状态。</Typography.Text>
          </Space>
        </Form>
      </Card>

      <Card
        title="我的上报记录"
        style={{ marginTop: 16 }}
        extra={<Tag>{reports.data?.meta.total ?? 0} 条</Tag>}
      >
        <Table<MyReport>
          rowKey="id"
          size="small"
          loading={reports.isLoading}
          dataSource={reports.data?.data ?? []}
          pagination={{
            current: reports.data?.meta.page ?? page,
            pageSize: reports.data?.meta.pageSize ?? 10,
            total: reports.data?.meta.total ?? 0,
            showSizeChanger: false,
            onChange: setPage,
          }}
          locale={{ emptyText: '尚无上报记录' }}
          columns={[
            {
              title: '时间',
              dataIndex: 'createdAt',
              width: 150,
              render: (value: string) => formatBusinessDateTime(value),
            },
            {
              title: '订单',
              key: 'order',
              width: 200,
              render: (_, row) => (
                <div>
                  <div>{row.orderNo}</div>
                  <div className="secondary-text">{row.customerName}</div>
                </div>
              ),
            },
            {
              title: '关联任务',
              key: 'task',
              width: 210,
              render: (_, row) =>
                row.productionTask ? (
                  <span>
                    {row.productionTask.productName} · {row.productionTask.processName}
                  </span>
                ) : (
                  <Tag>订单级</Tag>
                ),
            },
            { title: '问题描述', dataIndex: 'description', ellipsis: true },
          ]}
        />
      </Card>
    </div>
  );
}
