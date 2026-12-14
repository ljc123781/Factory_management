import {
  CheckCircleOutlined,
  ExclamationCircleOutlined,
  ReloadOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Col,
  Descriptions,
  Divider,
  Flex,
  Input,
  InputNumber,
  Modal,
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

const TIMEOUT_MS = 5_000;
const UNKNOWN_CODES = new Set(['NETWORK_TIMEOUT', 'NETWORK_ERROR', 'IDEMPOTENCY_IN_PROGRESS']);

interface PendingArrival {
  purchaseItemId: string;
  purchaseOrderId: string;
  purchaseNo: string;
  purchaseStatus: 'ORDERED' | 'PARTIALLY_ARRIVED' | 'ARRIVED';
  orderId: string;
  orderNo: string;
  customerName: string;
  dueDate: string;
  supplierName: string;
  partCode: string;
  partName: string;
  partSpec: string;
  partUnit: string | null;
  purchaseQuantity: number;
  arrivedQuantity: number;
  remainingQuantity: number;
}

interface ArrivalResult {
  id: string;
  purchaseNo: string;
  orderNo: string;
  quantity: number;
  cumulativeArrived: number;
  remainingQuantity: number;
  purchaseQuantity: number;
  arrivedAt: string;
}

interface StoredAttempt {
  key: string;
  quantity: number;
  remark: string;
}

function storageKey(purchaseItemId: string) {
  return `factory:arrival-attempt:${purchaseItemId}`;
}

function readAttempt(purchaseItemId: string): StoredAttempt | null {
  try {
    const raw = sessionStorage.getItem(storageKey(purchaseItemId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as StoredAttempt;
    return parsed.key ? parsed : null;
  } catch {
    return null;
  }
}

function writeAttempt(purchaseItemId: string, attempt: StoredAttempt) {
  sessionStorage.setItem(storageKey(purchaseItemId), JSON.stringify(attempt));
}

function clearAttempt(purchaseItemId: string) {
  sessionStorage.removeItem(storageKey(purchaseItemId));
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(value));
}

export default function LogisticsPage() {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const pending = useQuery({
    queryKey: ['arrivals', 'pending'],
    queryFn: () => api.get<{ data: PendingArrival[] }>('/arrivals/pending'),
    refetchOnWindowFocus: true,
  });

  const [selected, setSelected] = useState<PendingArrival | null>(null);
  const [quantity, setQuantity] = useState<number | null>(null);
  const [remark, setRemark] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [querying, setQuerying] = useState(false);
  const [unknown, setUnknown] = useState<{ key: string; message: string } | null>(null);
  const [success, setSuccess] = useState<ArrivalResult | null>(null);

  function openItem(item: PendingArrival) {
    setSelected(item);
    setSuccess(null);
    const stored = readAttempt(item.purchaseItemId);
    setQuantity(stored?.quantity ?? item.remainingQuantity);
    setRemark(stored?.remark ?? '');
    setUnknown(
      stored
        ? {
            key: stored.key,
            message: '该采购明细有一笔未确认的到货请求，请先查询结果或使用同一幂等键重试。',
          }
        : null,
    );
  }

  function closeModal() {
    if (submitting) return;
    setSelected(null);
    setUnknown(null);
    setSuccess(null);
  }

  function finish(result: ArrivalResult) {
    if (!selected) return;
    clearAttempt(selected.purchaseItemId);
    setSuccess(result);
    setUnknown(null);
    void queryClient.invalidateQueries({ queryKey: ['arrivals', 'pending'] });
  }

  async function submitWithKey(key: string, body: StoredAttempt) {
    if (!selected) return;
    writeAttempt(selected.purchaseItemId, body);
    setSubmitting(true);
    try {
      const response = await api.post<{ data: ArrivalResult }>(
        `/purchase-items/${selected.purchaseItemId}/arrivals`,
        { quantity: body.quantity, remark: body.remark || null },
        { 'Idempotency-Key': key },
        TIMEOUT_MS,
      );
      finish(response.data);
      void message.success(`到货 ${response.data.quantity} 件已登记`);
    } catch (error) {
      const apiError = error instanceof ApiError ? error : undefined;
      if (apiError && UNKNOWN_CODES.has(apiError.code)) {
        setUnknown({
          key,
          message:
            apiError.code === 'IDEMPOTENCY_IN_PROGRESS'
              ? '服务端仍在处理这笔请求，请稍后点击“查询结果”，不要新建另一笔。'
              : '请求超时或网络中断，结果未知。请求可能已保存，请先查询结果；也可用同一幂等键重试。',
        });
      } else {
        void message.error(apiError?.message ?? '到货登记失败');
      }
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSubmit() {
    if (!selected) return;
    if (!quantity || !Number.isInteger(quantity) || quantity <= 0) {
      void message.warning('到货数量必须是正整数');
      return;
    }
    if (quantity > selected.remainingQuantity) {
      void message.warning(`到货数量不能超过剩余 ${selected.remainingQuantity} 件`);
      return;
    }
    if (unknown) {
      await submitWithKey(unknown.key, { key: unknown.key, quantity, remark });
      return;
    }
    const key = crypto.randomUUID();
    await submitWithKey(key, { key, quantity, remark });
  }

  async function handleRetry() {
    if (!selected || !unknown) return;
    const stored = readAttempt(selected.purchaseItemId);
    if (!stored || stored.key !== unknown.key) {
      void message.warning('未找到原始请求数据，请先查询结果');
      return;
    }
    await submitWithKey(stored.key, stored);
  }

  async function handleQuery() {
    if (!selected || !unknown) return;
    setQuerying(true);
    try {
      const response = await api.get<{
        data: {
          status: 'IN_PROGRESS' | 'COMPLETED';
          arrival: ArrivalResult | null;
        };
      }>(`/arrivals/by-key/${encodeURIComponent(unknown.key)}`);
      if (response.data.status === 'COMPLETED' && response.data.arrival) {
        finish(response.data.arrival);
        void message.success('已查询到服务端记录，到货登记成功');
      } else {
        void message.info('服务端仍在处理，请稍后再查询');
      }
    } catch (error) {
      const apiError = error instanceof ApiError ? error : undefined;
      if (apiError?.status === 404) {
        void message.warning('服务端没有这笔请求，可安全使用同一幂等键重试');
      } else {
        void message.error(apiError?.message ?? '查询结果失败');
      }
    } finally {
      setQuerying(false);
    }
  }

  const items = pending.data?.data ?? [];

  return (
    <Space direction="vertical" size="middle" style={{ width: '100%' }}>
      <Flex justify="space-between" align="flex-start" gap={12} wrap>
        <div>
          <Typography.Title level={4} style={{ margin: 0 }}>
            到货登记
          </Typography.Title>
          <Typography.Text type="secondary">物流部 · 按采购明细登记实际到货数量</Typography.Text>
        </div>
        <Space>
          <Link to="/tablet/logistics/shipping">
            <Button>发货登记</Button>
          </Link>
          <Button
            icon={<ReloadOutlined />}
            onClick={() => void pending.refetch()}
            loading={pending.isFetching}
          >
            刷新
          </Button>
        </Space>
      </Flex>

      <Alert
        type="info"
        showIcon
        message="同一笔到货只登记一次"
        description="网络超时会显示“结果未知”，此时请先查询结果，或使用同一幂等键重试；不要另开一笔，否则可能被累计到货守卫拒绝。"
      />

      <PageState
        loading={pending.isLoading}
        error={pending.error}
        empty={!pending.isLoading && items.length === 0}
        onRetry={() => void pending.refetch()}
      >
        {items.length === 0 ? (
          <Card>
            <Typography.Text type="secondary">当前没有待收货的采购明细。</Typography.Text>
          </Card>
        ) : (
          <Row gutter={[12, 12]}>
            {items.map((item) => {
              const stored = readAttempt(item.purchaseItemId);
              return (
                <Col xs={24} lg={12} key={item.purchaseItemId}>
                  <Card
                    title={
                      <Space wrap>
                        <Typography.Text strong>{item.purchaseNo}</Typography.Text>
                        <Tag color={item.purchaseStatus === 'ORDERED' ? 'blue' : 'orange'}>
                          {item.purchaseStatus === 'ORDERED' ? '已下单' : '部分到货'}
                        </Tag>
                        {stored ? <Tag color="red">有未确认请求</Tag> : null}
                      </Space>
                    }
                    extra={<Typography.Text type="secondary">{item.orderNo}</Typography.Text>}
                  >
                    <Descriptions column={2} size="small" colon={false}>
                      <Descriptions.Item label="客户">{item.customerName}</Descriptions.Item>
                      <Descriptions.Item label="交期">{formatDate(item.dueDate)}</Descriptions.Item>
                      <Descriptions.Item label="供应商">{item.supplierName}</Descriptions.Item>
                      <Descriptions.Item label="配件">
                        {item.partName}
                        {item.partSpec ? ` / ${item.partSpec}` : ''}
                      </Descriptions.Item>
                      <Descriptions.Item label="采购量">{item.purchaseQuantity}</Descriptions.Item>
                      <Descriptions.Item label="已到货">{item.arrivedQuantity}</Descriptions.Item>
                      <Descriptions.Item label="剩余" span={2}>
                        <Typography.Text strong style={{ fontSize: 18 }}>
                          {item.remainingQuantity}
                        </Typography.Text>{' '}
                        {item.partUnit ?? '件'}
                      </Descriptions.Item>
                    </Descriptions>
                    <Divider style={{ margin: '12px 0' }} />
                    <Button type="primary" size="large" block onClick={() => openItem(item)}>
                      登记到货
                    </Button>
                  </Card>
                </Col>
              );
            })}
          </Row>
        )}
      </PageState>

      <Modal
        open={Boolean(selected)}
        title={selected ? `登记到货 · ${selected.purchaseNo}` : '登记到货'}
        onCancel={closeModal}
        footer={null}
        destroyOnHidden
        maskClosable={!submitting}
      >
        {selected ? (
          success ? (
            <Result
              status="success"
              icon={<CheckCircleOutlined />}
              title="到货登记成功"
              subTitle={`${success.purchaseNo} 本次到货 ${success.quantity} 件，累计 ${success.cumulativeArrived}/${success.purchaseQuantity} 件`}
              extra={[
                <Button type="primary" key="close" onClick={closeModal}>
                  完成
                </Button>,
              ]}
            />
          ) : (
            <Space direction="vertical" size="middle" style={{ width: '100%' }}>
              <Descriptions column={2} size="small" bordered>
                <Descriptions.Item label="采购单">{selected.purchaseNo}</Descriptions.Item>
                <Descriptions.Item label="订单">{selected.orderNo}</Descriptions.Item>
                <Descriptions.Item label="配件" span={2}>
                  {selected.partCode} · {selected.partName}
                  {selected.partSpec ? ` / ${selected.partSpec}` : ''}
                </Descriptions.Item>
                <Descriptions.Item label="采购量">{selected.purchaseQuantity}</Descriptions.Item>
                <Descriptions.Item label="剩余可到货">{selected.remainingQuantity}</Descriptions.Item>
              </Descriptions>

              {unknown ? (
                <Alert
                  type="warning"
                  showIcon
                  icon={<ExclamationCircleOutlined />}
                  message="结果未知，请勿新建另一笔"
                  description={
                    <Space direction="vertical" size={4}>
                      <span>{unknown.message}</span>
                      <Typography.Text code copyable={{ text: unknown.key }} style={{ fontSize: 12 }}>
                        幂等键 {unknown.key}
                      </Typography.Text>
                    </Space>
                  }
                  action={
                    <Space direction="vertical">
                      <Button size="small" icon={<SearchOutlined />} loading={querying} onClick={handleQuery}>
                        查询结果
                      </Button>
                      <Button size="small" onClick={handleRetry} loading={submitting}>
                        同键重试
                      </Button>
                    </Space>
                  }
                />
              ) : null}

              <div>
                <Typography.Text strong>本次到货数量</Typography.Text>
                <InputNumber
                  id="arrivalQuantity"
                  min={1}
                  max={selected.remainingQuantity}
                  precision={0}
                  value={quantity}
                  onChange={(value) => setQuantity(value)}
                  disabled={Boolean(unknown) || submitting}
                  size="large"
                  style={{ width: '100%', marginTop: 6 }}
                />
              </div>
              <div>
                <Typography.Text strong>备注（可选）</Typography.Text>
                <Input.TextArea
                  id="arrivalRemark"
                  value={remark}
                  onChange={(event) => setRemark(event.target.value)}
                  disabled={Boolean(unknown) || submitting}
                  maxLength={500}
                  rows={2}
                  style={{ marginTop: 6 }}
                />
              </div>

              <Button
                type="primary"
                size="large"
                block
                onClick={handleSubmit}
                loading={submitting}
                disabled={Boolean(unknown)}
              >
                确认到货
              </Button>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                金额与数量以服务端累计校验为准；提交成功后本页会刷新待收货列表。
              </Typography.Text>
            </Space>
          )
        ) : null}
      </Modal>
    </Space>
  );
}
