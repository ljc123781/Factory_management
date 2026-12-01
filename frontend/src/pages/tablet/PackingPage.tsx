import { CheckCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Divider,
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
import { PageState } from '../../components/AsyncState';
import { ApiError, api } from '../../lib/api';
import type { PackingQueueItem } from '../admin/packing/types';

const TIMEOUT_MS = 5_000;
const UNKNOWN_CODES = new Set(['NETWORK_TIMEOUT', 'NETWORK_ERROR', 'IDEMPOTENCY_IN_PROGRESS']);

interface PackingResult {
  id: string;
  orderNo: string;
  quantity: number;
  passedQuantity: number;
  packedQuantity: number;
  remainingQuantity: number;
}

interface PackingDraft {
  key: string;
  quantity: number | null;
  remark: string;
}

function storageKey(orderId: string) {
  return `factory:packing-attempt:${orderId}`;
}

function readDraft(orderId: string): PackingDraft | null {
  const raw = sessionStorage.getItem(storageKey(orderId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<PackingDraft>;
    if (typeof parsed.key !== 'string' || !parsed.key) return null;
    return {
      key: parsed.key,
      quantity: typeof parsed.quantity === 'number' ? parsed.quantity : null,
      remark: typeof parsed.remark === 'string' ? parsed.remark : '',
    };
  } catch {
    return null;
  }
}

function writeDraft(orderId: string, draft: PackingDraft) {
  sessionStorage.setItem(storageKey(orderId), JSON.stringify(draft));
}

function clearDraft(orderId: string) {
  sessionStorage.removeItem(storageKey(orderId));
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value));
}

export default function PackingPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const queue = useQuery({
    queryKey: ['packing', 'queue'],
    queryFn: () => api.get<{ data: PackingQueueItem[] }>('/tablet/packing/queue'),
    refetchOnWindowFocus: true,
  });

  const [selected, setSelected] = useState<PackingQueueItem | null>(null);
  const [quantity, setQuantity] = useState<number | null>(null);
  const [remark, setRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [unknown, setUnknown] = useState<{ key: string; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<PackingResult | null>(null);

  function openItem(item: PackingQueueItem) {
    const draft = readDraft(item.orderId);
    setSelected(item);
    setQuantity(draft?.quantity ?? item.remainingQuantity);
    setRemark(draft?.remark ?? '');
    setUnknown(
      draft
        ? { key: draft.key, message: '上次提交结果未确认；可刷新结果或使用同一幂等键重试。' }
        : null,
    );
    setError(null);
    setSuccess(null);
  }

  function close() {
    setSelected(null);
    setSuccess(null);
    setUnknown(null);
    setError(null);
  }

  async function submit(key: string) {
    if (!selected || !quantity) return;
    if (quantity <= 0 || quantity > selected.remainingQuantity) {
      setError(`包装数量必须为 1–${selected.remainingQuantity} 的整数`);
      return;
    }
    writeDraft(selected.orderId, { key, quantity, remark });
    setSubmitting(true);
    setError(null);
    try {
      const result = await api.post<{ data: PackingResult }>(
        `/orders/${selected.orderId}/packing-records`,
        { quantity, remark: remark.trim() || undefined },
        { 'Idempotency-Key': key },
        TIMEOUT_MS,
      );
      clearDraft(selected.orderId);
      setSuccess(result.data);
      setUnknown(null);
      void queryClient.invalidateQueries({ queryKey: ['packing', 'queue'] });
      void queryClient.invalidateQueries({ queryKey: ['packing-summary', selected.orderId] });
    } catch (caught) {
      const apiError = caught instanceof ApiError ? caught : null;
      if (apiError && UNKNOWN_CODES.has(apiError.code)) {
        writeDraft(selected.orderId, { key, quantity, remark });
        setUnknown({ key, message: apiError.message });
      } else {
        clearDraft(selected.orderId);
        setError(apiError?.message ?? '包装登记失败，请稍后重试');
        void message.error('包装登记失败');
      }
    } finally {
      setSubmitting(false);
    }
  }

  function startSubmit() {
    if (!selected) return;
    const key = readDraft(selected.orderId)?.key ?? crypto.randomUUID();
    void submit(key);
  }

  async function refreshResult() {
    if (!selected) return;
    setSubmitting(true);
    try {
      await queue.refetch();
      const stillPending = (queue.data?.data ?? []).some((item) => item.orderId === selected.orderId);
      if (!stillPending) {
        clearDraft(selected.orderId);
        void message.success('该订单已包装完成');
        close();
      } else {
        void message.warning('尚未查询到服务端包装结果，可继续使用同一幂等键重试');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Space style={{ width: '100%', justifyContent: 'space-between' }} wrap>
        <div>
          <Typography.Title level={3} style={{ marginBottom: 4 }}>
            包装任务
          </Typography.Title>
          <Typography.Text type="secondary">只能包装管理员已放行的合格数量；累计不得超过放行量。</Typography.Text>
        </div>
        <Button icon={<ReloadOutlined />} onClick={() => void queue.refetch()} loading={queue.isFetching}>
          刷新
        </Button>
      </Space>

      <Alert
        type="info"
        showIcon
        message="包装数量受放行量约束"
        description="本次包装数量必须为正整数且不超过当前剩余；网络超时后请使用同一幂等键重试，避免重复累计。"
      />

      <PageState
        loading={queue.isLoading}
        error={queue.error}
        empty={(queue.data?.data ?? []).length === 0}
        onRetry={() => void queue.refetch()}
      >
        <Row gutter={[16, 16]}>
          {(queue.data?.data ?? []).map((item) => (
            <Col xs={24} md={12} xl={8} key={item.orderId}>
              <Card
                title={
                  <Space>
                    <Typography.Text strong>{item.orderNo}</Typography.Text>
                    <Tag color="blue">待包装</Tag>
                  </Space>
                }
                extra={<Typography.Text type="secondary">{formatDate(item.dueDate)} 交期</Typography.Text>}
              >
                <Space direction="vertical" size={6} style={{ width: '100%' }}>
                  <Typography.Text>客户：{item.customerName}</Typography.Text>
                  <Typography.Text type="secondary">
                    产品：{item.productCode} · {item.productName} · {item.productSpec}
                  </Typography.Text>
                  <Divider style={{ margin: '8px 0' }} />
                  <Space size="large" wrap>
                    <span>
                      <Typography.Text type="secondary">已放行</Typography.Text>
                      <Typography.Text strong style={{ marginLeft: 4 }}>{item.passedQuantity}</Typography.Text>
                    </span>
                    <span>
                      <Typography.Text type="secondary">已包装</Typography.Text>
                      <Typography.Text strong style={{ marginLeft: 4 }}>{item.packedQuantity}</Typography.Text>
                    </span>
                    <span>
                      <Typography.Text type="secondary">剩余</Typography.Text>
                      <Typography.Text strong style={{ marginLeft: 4, color: '#1677ff' }}>{item.remainingQuantity}</Typography.Text>
                    </span>
                  </Space>
                  <Progress
                    percent={Math.round((item.packedQuantity / Math.max(1, item.passedQuantity)) * 100)}
                    size="small"
                  />
                  <Button type="primary" block onClick={() => openItem(item)}>
                    包装
                  </Button>
                </Space>
              </Card>
            </Col>
          ))}
        </Row>
      </PageState>

      <Modal
        title={selected ? `包装 · ${selected.orderNo}` : '包装'}
        open={Boolean(selected)}
        onCancel={close}
        footer={null}
        destroyOnHidden
      >
        {selected ? (
          success ? (
            <Result
              status="success"
              icon={<CheckCircleOutlined style={{ color: '#52c41a' }} />}
              title="包装登记成功"
              subTitle={`${success.orderNo} 本次包装 ${success.quantity} 件，累计 ${success.packedQuantity}/${success.passedQuantity} 件`}
              extra={
                <Button type="primary" onClick={close}>
                  完成
                </Button>
              }
            />
          ) : (
            <Space direction="vertical" size="middle" style={{ width: '100%' }}>
              <div>
                <Typography.Text type="secondary">已放行 / 已包装 / 剩余</Typography.Text>
                <div style={{ fontSize: 20, fontWeight: 600 }}>
                  {selected.passedQuantity} / {selected.packedQuantity} / {selected.remainingQuantity}
                </div>
              </div>
              <div>
                <Typography.Text>本次包装数量</Typography.Text>
                <InputNumber
                  id="packingQuantity"
                  min={1}
                  max={selected.remainingQuantity}
                  precision={0}
                  value={quantity}
                  onChange={setQuantity}
                  style={{ width: '100%' }}
                  disabled={Boolean(unknown)}
                />
              </div>
              <div>
                <Typography.Text>备注（可选）</Typography.Text>
                <Input.TextArea
                  id="packingRemark"
                  rows={2}
                  maxLength={500}
                  value={remark}
                  onChange={(event) => setRemark(event.target.value)}
                />
              </div>

              {error ? <Alert type="error" showIcon message={error} /> : null}
              {unknown ? (
                <Alert
                  type="warning"
                  showIcon
                  message="结果未知，请勿新建另一笔"
                  description={
                    <Space direction="vertical">
                      <span>{unknown.message}</span>
                      <Typography.Text code>{unknown.key}</Typography.Text>
                      <Space>
                        <Button size="small" onClick={() => void refreshResult()} loading={submitting}>
                          刷新结果
                        </Button>
                        <Button size="small" onClick={() => void submit(unknown.key)} loading={submitting}>
                          同键重试
                        </Button>
                      </Space>
                    </Space>
                  }
                />
              ) : null}

              <Button
                type="primary"
                block
                onClick={startSubmit}
                loading={submitting}
                disabled={Boolean(unknown) || selected.remainingQuantity <= 0}
              >
                确认包装
              </Button>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                数量与剩余以服务端累计为准；提交成功后本页会刷新待包装队列。
              </Typography.Text>
            </Space>
          )
        ) : null}
      </Modal>
    </Space>
  );
}
