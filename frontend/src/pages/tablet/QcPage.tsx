import { CameraOutlined, ReloadOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Empty,
  Form,
  Input,
  InputNumber,
  Modal,
  Progress,
  Result,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { ErrorState } from '../../components/AsyncState';
import { ApiError, api } from '../../lib/api';
import { formatBusinessDate } from '../admin/orders/shared';
import type { Inspection } from '../admin/inspections/types';

interface RecordFormValues {
  inspectedQuantity: number;
  qualifiedQuantity: number;
  unqualifiedQuantity: number;
  note?: string;
}

export default function QcPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [active, setActive] = useState<Inspection | null>(null);
  const [lastRecorded, setLastRecorded] = useState<Inspection | null>(null);
  const [form] = Form.useForm<RecordFormValues>();

  const inspected = Form.useWatch('inspectedQuantity', form) as number | undefined;
  const qualified = Form.useWatch('qualifiedQuantity', form) as number | undefined;
  const unqualified = Form.useWatch('unqualifiedQuantity', form) as number | undefined;
  const balanced =
    typeof inspected === 'number' &&
    typeof qualified === 'number' &&
    typeof unqualified === 'number' &&
    qualified + unqualified === inspected;

  const pending = useQuery({
    queryKey: ['inspections', 'pending'],
    queryFn: () => api.get<{ data: Inspection[] }>('/inspections/pending'),
  });

  const record = useMutation({
    mutationFn: (values: RecordFormValues) =>
      api.post<{ data: Inspection }>(`/inspections/${active?.id}/results`, values),
    onSuccess: (result) => {
      setLastRecorded(result.data);
      setActive(null);
      form.resetFields();
      void message.success('质检结果已提交，等待管理员放行');
      void queryClient.invalidateQueries({ queryKey: ['inspections', 'pending'] });
    },
  });

  function openRecord(inspection: Inspection) {
    setActive(inspection);
    form.setFieldsValue({
      inspectedQuantity: inspection.quantity,
      qualifiedQuantity: inspection.quantity,
      unqualifiedQuantity: 0,
      note: '',
    });
    record.reset();
  }

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            质检录入
          </Typography.Title>
          <Typography.Text type="secondary">
            品控只记录检验结果；放行由管理员决定，未放行不计入可包装数量。
          </Typography.Text>
        </div>
        <Button icon={<ReloadOutlined />} onClick={() => void pending.refetch()} loading={pending.isFetching}>
          刷新
        </Button>
      </div>

      <Alert
        type="info"
        showIcon
        message="M 版本仅支持全合格"
        description="检验量必须等于合格量 + 不合格量；不合格返工/报废属于 F 范围，提交不合格会被明确拒绝。"
      />

      {lastRecorded ? (
        <Result
          status="success"
          title="检验结果已提交"
          subTitle={`${lastRecorded.orderNo} · 检验 ${lastRecorded.quantity} 件，合格 ${lastRecorded.result?.qualifiedQuantity ?? lastRecorded.quantity} 件，等待管理员放行。`}
          extra={<Button onClick={() => setLastRecorded(null)}>继续录入</Button>}
        />
      ) : null}

      {pending.isLoading ? (
        <Card>
          <Spin />
        </Card>
      ) : pending.error ? (
        <ErrorState error={pending.error} onRetry={() => void pending.refetch()} />
      ) : (pending.data?.data.length ?? 0) === 0 ? (
        <Card>
          <Empty description="暂无待录入的质检任务" />
        </Card>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(340px, 1fr))',
            gap: 16,
          }}
        >
          {pending.data?.data.map((inspection) => (
            <Card key={inspection.id} size="small">
              <Space direction="vertical" size={6} style={{ width: '100%' }}>
                <Space wrap>
                  <Tag color="gold">待录入</Tag>
                  <Typography.Text strong>{inspection.orderNo}</Typography.Text>
                  <Typography.Text type="secondary">交期 {formatBusinessDate(inspection.dueDate)}</Typography.Text>
                </Space>
                <Typography.Text>
                  {inspection.product.code} · {inspection.product.name}
                </Typography.Text>
                <Typography.Text type="secondary">
                  规格 {inspection.product.spec || '—'} · 部门 {inspection.department.name} · 工艺 {inspection.processName}
                </Typography.Text>
                <Space split="·" wrap>
                  <Typography.Text>检验量 {inspection.quantity} 件</Typography.Text>
                  <Typography.Text type="secondary">来源生产任务已完工</Typography.Text>
                </Space>
                <Progress percent={0} showInfo={false} />
                <Button type="primary" icon={<CameraOutlined />} block onClick={() => openRecord(inspection)}>
                  录入检验
                </Button>
              </Space>
            </Card>
          ))}
        </div>
      )}

      <Modal
        title={active ? `质检录入 · ${active.orderNo}` : '质检录入'}
        open={active !== null}
        onCancel={() => setActive(null)}
        onOk={() => form.submit()}
        okText="提交质检结果"
        confirmLoading={record.isPending}
        destroyOnHidden
        width={560}
      >
        {record.error ? (
          <Alert
            type="error"
            showIcon
            style={{ marginBottom: 16 }}
            message={record.error instanceof ApiError ? record.error.message : '提交失败，请稍后重试'}
          />
        ) : null}
        {active ? (
          <Alert
            type="info"
            style={{ marginBottom: 16 }}
            message={`${active.product.code} · ${active.product.name} · ${active.product.spec}`}
            description={`下发可检量 ${active.quantity} 件；合格 + 不合格必须等于检验量，且不得超过下发量。`}
          />
        ) : null}
        <Form<RecordFormValues>
          form={form}
          layout="vertical"
          onFinish={(values) => record.mutate(values)}
        >
          <Form.Item
            label="本次检验量"
            name="inspectedQuantity"
            rules={[{ required: true, message: '请输入检验量' }]}
          >
            <InputNumber id="inspectionInspected" min={1} precision={0} max={active?.quantity} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            label="合格量"
            name="qualifiedQuantity"
            rules={[{ required: true, message: '请输入合格量' }]}
          >
            <InputNumber id="inspectionQualified" min={0} precision={0} max={active?.quantity} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item
            label="不合格量"
            name="unqualifiedQuantity"
            rules={[{ required: true, message: '请输入不合格量' }]}
          >
            <InputNumber id="inspectionUnqualified" min={0} precision={0} max={active?.quantity} style={{ width: '100%' }} />
          </Form.Item>
          <Alert
            type={balanced ? 'success' : 'warning'}
            showIcon
            style={{ marginBottom: 16 }}
            message={
              balanced
                ? `数量核对通过：${qualified} + ${unqualified} = ${inspected}`
                : '合格量 + 不合格量必须等于检验量'
            }
          />
          <Form.Item label="检验备注" name="note">
            <Input.TextArea id="inspectionNote" rows={2} maxLength={500} showCount placeholder="可选，如外观/尺寸检验说明" />
          </Form.Item>
        </Form>
      </Modal>
    </Space>
  );
}
