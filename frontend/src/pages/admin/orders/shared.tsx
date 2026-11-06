import { Tag } from 'antd';
import type { OrderStatus } from './types';

const STATUS_META: Record<OrderStatus, { label: string; color: string }> = {
  PENDING_PURCHASE: { label: '待采购', color: 'default' },
  PURCHASING: { label: '采购中', color: 'processing' },
  IN_PRODUCTION: { label: '生产中', color: 'blue' },
  PENDING_QC: { label: '待质检', color: 'purple' },
  QC_DONE: { label: '质检完成', color: 'cyan' },
  PACKING: { label: '包装中', color: 'gold' },
  SHIPPING: { label: '发货中', color: 'orange' },
  COMPLETED: { label: '已完成', color: 'success' },
};

export const ORDER_STATUS_OPTIONS = (Object.keys(STATUS_META) as OrderStatus[]).map((value) => ({
  value,
  label: STATUS_META[value].label,
}));

export function OrderStatusTag({ status }: { status: OrderStatus }) {
  const meta = STATUS_META[status];
  return <Tag color={meta.color}>{meta.label}</Tag>;
}

const dateFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const dateTimeFormatter = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function formatBusinessDate(value: string): string {
  return dateFormatter.format(new Date(value));
}

export function formatBusinessDateTime(value: string): string {
  return dateTimeFormatter.format(new Date(value));
}
