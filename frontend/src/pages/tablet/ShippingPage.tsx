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
import { Link } from 'react-router-dom';
import { PageState } from '../../components/AsyncState';
import { ApiError, api } from '../../lib/api';
import type { ShipmentQueueItem } from '../admin/shipping/types';

const TIMEOUT_MS = 5_000;
const UNKNOWN_CODES = new Set(['NETWORK_TIMEOUT', 'NETWORK_ERROR', 'IDEMPOTENCY_IN_PROGRESS']);

interface ShipmentResult {
  id: string;
  orderNo: string;
  quantity: number;
  shippedQuantity: number;
  orderedQuantity: number;
  remainingQuantity: number;
  orderStatus: string;
}

interface ShipmentDraft {
  key: string;
  quantity: number | null;
  remark: string;
}

function storageKey(orderId: string) {
  return `factory:shipment-attempt:${orderId}`;
}

function readDraft(orderId: string): ShipmentDraft | null {
  const raw = sessionStorage.getItem(storageKey(orderId));
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<ShipmentDraft>;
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

function writeDraft(orderId: string, draft: ShipmentDraft) {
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

export default function ShippingPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const queue = useQuery({
    queryKey: ['shipping', 'queue'],
    queryFn: () => api.get<{ data: ShipmentQueueItem[] }>('/tablet/logistics/queue'),
    refetchOnWindowFocus: true,
  });

  const [selected, setSelected] = useState<ShipmentQueueItem | null>(null);
  const [quantity, setQuantity] = useState<number | null>(null);
  const [remark, setRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [unknown, setUnknown] = useState<{ key: string; message: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<ShipmentResult | null>(null);

  function openItem(item: ShipmentQueueItem) {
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
      setError(`发货数量必须为 1–${selected.remainingQuantity} 的整数`);
      return;
    }
    writeDraft(selected.orderId, { key, quantity, remark });
    setSubmitting(true);
    setError(null);
    try {
      const result = await api.post<{ data: ShipmentResult }>(
        `/orders/${selected.orderId}/shipments`,
        { quantity, remark: remark.trim() || undefined },
        { 'Idempotency-Key': key },
        TIMEOUT_MS,
      );
      clearDraft(selected.orderId);
      setSuccess(result.data);
      setUnknown(null);
      void queryClient.invalidateQueries({ queryKey: ['shipping', 'queue'] });
      void queryClient.invalidateQueries({ queryKey: ['shipment-summary', selected.orderId] });
      void queryClient.invalidateQueries({ queryKey: ['order', selected.orderId] });
    } catch (caught) {
      const apiError = caught instanceof ApiError ? caught : null;
      if (apiError && UNKNOWN_CODES.has(apiError.code)) {
        writeDraft(selected.orderId, { key, quantity, remark });
        setUnknown({ key, message: apiError.message });
      } else {
        clearDraft(selected.orderId);
        setError(apiError?.message ?? '发货登记失败，请稍后重试');
        void message.error('发货登记失败');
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
        void message.success('该订单已发货完成');
        close();
      } else {
        void message.warning('尚未查询到服务端发货结果，可继续使用同一幂等键重试');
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
            发货登记
          </Typography.Title>
          <Typography.Text type="secondary">
            只能发管理员已触发、且已包装的订单；累计不得超过可发货量与应交量。
          </Typography.Text>
        </div>
        <Space>
          <Link to="/tablet/logistics">
            <Button>到货登记</Button>
          </Link>
          <Button icon={<ReloadOutlined />} onClick={() => void queue.refetch()} loading={queue.isFetching}>
            刷新
          </Button>
        </Space>
      </Space>

      <Alert
        type="info"
        showIcon
        message="发货数量受包装量与应交量双重约束"
        description="本次发货必须为正整数且不超过剩余；网络超时后请使用同一幂等键重试，避免重复累计。"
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
                    <Tag color="blue">待发货</Tag>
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
                      <Typography.Text type="secondary">应交</Typography.Text>
                      <Typography.Text strong style={{ marginLeft: 4 }}>{item.orderedQuantity}</Typography.Text>
                    </span>
                    <span>
                      <Typography.Text type="secondary">已包装</Typography.Text>
                      <Typography.Text strong style={{ marginLeft: 4 }}>{item.packedQuantity}</Typography.Text>
                    </span>
                    <span>
                      <Typography.Text type="secondary">已发货</Typography.Text>
                      <Typography.Text strong style={{ marginLeft: 4 }}>{item.shippedQuantity}</Typography.Text>
                    </span>
                    <span>
                      <Typography.Text type="secondary">可发</Typography.Text>
                      <Typography.Text strong style={{ marginLeft: 4, color: '#1677ff' }}>{item.remainingQuantity}</Typography.Text>
                    </span>
                  </Space>
                  <Progress
                    percent={Math.round((item.shippedQuantity / Math.max(1, item.orderedQuantity)) * 100)}
                    size="small"
                  />
                  <Button type="primary" block onClick={() => openItem(item)}>
                    发货
                  </Button>
                </Space>
              </Card>
            </Col>
          ))}
        </Row>
      </PageState>

      <Modal
        title={selected ? `发货 · ${selected.orderNo}` : '发货'}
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
              title="发货登记成功"
              subTitle={`${success.orderNo} 本次发货 ${success.quantity} 件，累计 ${success.shippedQuantity}/${success.orderedQuantity} 件`}
              extra={
                <Button type="primary" onClick={close}>
                  完成
                </Button>
              }
            />
          ) : (
            <Space direction="vertical" size="middle" style={{ width: '100%' }}>
              <div>
                <Typography.Text type="secondary">已包装 / 已发货 / 可发</Typography.Text>
                <div style={{ fontSize: 20, fontWeight: 600 }}>
                  {selected.packedQuantity} / {selected.shippedQuantity} / {selected.remainingQuantity}
                </div>
              </div>
              <div>
                <Typography.Text>本次发货数量</Typography.Text>
                <InputNumber
                  id="shipmentQuantity"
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
                  id="shipmentRemark"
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
                确认发货
              </Button>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                数量与剩余以服务端累计为准；足量后订单自动完成。
              </Typography.Text>
            </Space>
          )
        ) : null}
      </Modal>
    </Space>
  );
}
