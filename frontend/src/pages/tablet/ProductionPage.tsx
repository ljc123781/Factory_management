import { ReloadOutlined, ToolOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Descriptions,
  Empty,
  Input,
  InputNumber,
  Modal,
  Progress,
  Result,
  Row,
  Space,
  Tag,
  Typography,
} from 'antd';
import { useState } from 'react';
import { ErrorState, LoadingState } from '../../components/AsyncState';
import { ApiError, api } from '../../lib/api';
import { formatYuan } from '../../lib/money';
import type { ProductionTask } from '../admin/production/types';

const TIMEOUT_MS = 5_000;
const UNKNOWN_CODES = new Set(['NETWORK_TIMEOUT', 'NETWORK_ERROR']);

interface FeedbackResult {
  id: string;
  quantity: number;
  completedQuantity: number;
  remainingQuantity: number;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED';
}

interface StoredAttempt {
  key: string;
  quantity: number;
  note: string;
}

function storageKey(taskId: string) {
  return `factory:production-feedback:${taskId}`;
}

function readAttempt(taskId: string): StoredAttempt | null {
  try {
    const raw = sessionStorage.getItem(storageKey(taskId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAttempt;
    return parsed.key ? parsed : null;
  } catch {
    return null;
  }
}

function writeAttempt(taskId: string, attempt: StoredAttempt) {
  sessionStorage.setItem(storageKey(taskId), JSON.stringify(attempt));
}

function clearAttempt(taskId: string) {
  sessionStorage.removeItem(storageKey(taskId));
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value));
}

const STATUS_LABEL: Record<ProductionTask['status'], string> = {
  PENDING: '待开工',
  IN_PROGRESS: '生产中',
  COMPLETED: '已完工',
};

export default function ProductionPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const tasks = useQuery({
    queryKey: ['production', 'my-tasks'],
    queryFn: () => api.get<{ data: ProductionTask[] }>('/tablet/production/my-tasks'),
    refetchOnWindowFocus: true,
  });
  const history = useQuery({
    queryKey: ['production', 'history'],
    queryFn: () => api.get<{ data: ProductionTask[] }>('/tablet/production/order-history'),
    refetchOnWindowFocus: true,
  });

  const [selected, setSelected] = useState<ProductionTask | null>(null);
  const [quantity, setQuantity] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [unknown, setUnknown] = useState<{ key: string; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<FeedbackResult | null>(null);

  function openTask(task: ProductionTask) {
    setSelected(task);
    setError(null);
    setSuccess(null);
    const stored = readAttempt(task.id);
    setQuantity(stored?.quantity ?? task.remainingQuantity);
    setNote(stored?.note ?? '');
    setUnknown(
      stored
        ? {
            key: stored.key,
            message: '该任务有一笔未确认的报工请求，请使用同一幂等键重试。',
          }
        : null,
    );
  }

  function closeModal() {
    if (submitting) return;
    setSelected(null);
    setUnknown(null);
    setError(null);
    setSuccess(null);
  }

  function finish(result: FeedbackResult) {
    if (!selected) return;
    clearAttempt(selected.id);
    setSuccess(result);
    setUnknown(null);
    void message.success('报工成功');
    void queryClient.invalidateQueries({ queryKey: ['production', 'my-tasks'] });
    void queryClient.invalidateQueries({ queryKey: ['production', 'history'] });
  }

  async function submit() {
    if (!selected || quantity === null) return;
    const stored = readAttempt(selected.id);
    const attempt: StoredAttempt = stored
      ? { key: stored.key, quantity, note }
      : { key: crypto.randomUUID(), quantity, note };

    if (quantity < 1) {
      setError('报工数量必须大于 0');
      return;
    }
    if (quantity > selected.remainingQuantity) {
      setError(`本次报工不能超过剩余 ${selected.remainingQuantity} 件`);
      return;
    }

    writeAttempt(selected.id, attempt);
    setSubmitting(true);
    setError(null);
    try {
      const response = await api.post<{ data: FeedbackResult }>(
        `/production-orders/${selected.id}/feedbacks`,
        { quantity: attempt.quantity, note: attempt.note || null },
        { 'Idempotency-Key': attempt.key },
        TIMEOUT_MS,
      );
      finish(response.data);
    } catch (caught) {
      if (caught instanceof ApiError && UNKNOWN_CODES.has(caught.code)) {
        setUnknown({ key: attempt.key, message: caught.message });
      } else {
        setError(caught instanceof ApiError ? caught.message : '报工失败，请稍后重试');
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (tasks.isLoading) return <LoadingState />;
  if (tasks.error) {
    return <ErrorState error={tasks.error} onRetry={() => void tasks.refetch()} />;
  }

  const rows = tasks.data?.data ?? [];

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space wrap>
        <Typography.Title level={3} style={{ margin: 0 }}>
          生产任务
        </Typography.Title>
        <Tag>{rows.length} 个待生产</Tag>
        <Button icon={<ReloadOutlined />} onClick={() => void tasks.refetch()} loading={tasks.isFetching}>
          刷新
        </Button>
      </Space>
      <Typography.Text type="secondary">
        报工数量不得超过剩余任务量；网络超时后请使用同一幂等键重试，避免重复累计。
      </Typography.Text>

      {rows.length === 0 ? (
        <Card>
          <Empty description="当前部门没有待生产任务" />
        </Card>
      ) : (
        <Row gutter={[16, 16]}>
          {rows.map((task) => {
            const percent = Math.round((task.completedQuantity / task.quantity) * 100);
            return (
              <Col xs={24} lg={12} key={task.id}>
                <Card
                  title={
                    <Space wrap>
                      <Typography.Text strong>{task.processName}</Typography.Text>
                      <Tag color={task.status === 'IN_PROGRESS' ? 'processing' : 'default'}>
                        {STATUS_LABEL[task.status]}
                      </Tag>
                    </Space>
                  }
                  extra={<Typography.Text type="secondary">{task.orderNo}</Typography.Text>}
                >
                  <Descriptions size="small" column={2}>
                    <Descriptions.Item label="产品">
                      {task.product.code} · {task.product.name}
                    </Descriptions.Item>
                    <Descriptions.Item label="规格">{task.product.spec}</Descriptions.Item>
                    <Descriptions.Item label="来源配件">
                      {task.sourcePart ? `${task.sourcePart.code} · ${task.sourcePart.name}` : '—'}
                    </Descriptions.Item>
                    <Descriptions.Item label="交期">{formatDate(task.dueDate)}</Descriptions.Item>
                    <Descriptions.Item label="任务量">{task.quantity} 件</Descriptions.Item>
                    <Descriptions.Item label="已完成">{task.completedQuantity} 件</Descriptions.Item>
                    <Descriptions.Item label="工艺单价">
                      {typeof task.processUnitPriceCents === 'number'
                        ? formatYuan(task.processUnitPriceCents)
                        : '不公开'}
                    </Descriptions.Item>
                    <Descriptions.Item label="部门">{task.department.name}</Descriptions.Item>
                  </Descriptions>
                  <Progress percent={percent} size="small" style={{ margin: '8px 0 16px' }} />
                  <Button type="primary" block icon={<ToolOutlined />} onClick={() => openTask(task)}>
                    报工
                  </Button>
                </Card>
              </Col>
            );
          })}
        </Row>
      )}

      {(history.data?.data.length ?? 0) > 0 ? (
        <Card title="最近完工">
          <Space direction="vertical" style={{ width: '100%' }}>
            {history.data?.data.map((task) => (
              <Space key={task.id} wrap>
                <Tag color="green">已完工</Tag>
                <Typography.Text>{task.orderNo}</Typography.Text>
                <Typography.Text>{task.processName}</Typography.Text>
                <Typography.Text type="secondary">
                  {task.product.code} · {task.completedQuantity}/{task.quantity} 件
                </Typography.Text>
              </Space>
            ))}
          </Space>
        </Card>
      ) : null}

      <Modal
        title={selected ? `报工 · ${selected.orderNo}` : '报工'}
        open={Boolean(selected)}
        onCancel={closeModal}
        footer={null}
        destroyOnHidden
      >
        {success ? (
          <Result
            status="success"
            title="报工成功"
            subTitle={
              selected
                ? `${selected.orderNo} 本次报工 ${success.quantity} 件，累计 ${success.completedQuantity}/${selected.quantity} 件`
                : undefined
            }
            extra={
              <Button type="primary" onClick={closeModal}>
                完成
              </Button>
            }
          />
        ) : (
          <Space direction="vertical" size="middle" style={{ width: '100%' }}>
            {selected ? (
              <Descriptions size="small" column={2} bordered>
                <Descriptions.Item label="工艺">{selected.processName}</Descriptions.Item>
                <Descriptions.Item label="任务量">{selected.quantity} 件</Descriptions.Item>
                <Descriptions.Item label="已完成">{selected.completedQuantity} 件</Descriptions.Item>
                <Descriptions.Item label="剩余">{selected.remainingQuantity} 件</Descriptions.Item>
              </Descriptions>
            ) : null}

            {unknown ? (
              <Alert
                type="warning"
                showIcon
                message="结果未知，请勿新建另一笔"
                description={
                  <Space direction="vertical" size={4}>
                    <Typography.Text>{unknown.message}</Typography.Text>
                    <Typography.Text code copyable>
                      {unknown.key}
                    </Typography.Text>
                  </Space>
                }
              />
            ) : null}
            {error ? <Alert type="error" showIcon message={error} /> : null}

            <div>
              <Typography.Text>本次报工数量</Typography.Text>
              <InputNumber
                id="feedbackQuantity"
                min={1}
                max={selected?.remainingQuantity ?? 1}
                precision={0}
                style={{ width: '100%', marginTop: 6 }}
                value={quantity}
                onChange={(value) => setQuantity(value)}
                disabled={Boolean(unknown)}
              />
            </div>
            <div>
              <Typography.Text>备注（可选）</Typography.Text>
              <Input.TextArea
                id="feedbackNote"
                rows={2}
                maxLength={500}
                style={{ marginTop: 6 }}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            </div>

            <Button type="primary" block loading={submitting} onClick={() => void submit()}>
              {unknown ? '同键重试' : '提交报工'}
            </Button>
          </Space>
        )}
      </Modal>
    </Space>
  );
}
