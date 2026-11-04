import { Alert, Empty, Spin } from 'antd';
import type { ReactNode } from 'react';
import { ApiError } from '../lib/api';

export function LoadingState({ tip = '加载中…' }: { tip?: string }) {
  return (
    <div style={{ padding: 48, textAlign: 'center' }}>
      <Spin tip={tip}>
        <div style={{ minHeight: 60 }} />
      </Spin>
    </div>
  );
}

export function EmptyState({ description = '暂无数据' }: { description?: string }) {
  return <Empty description={description} style={{ padding: 32 }} />;
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  const apiError = error instanceof ApiError ? error : undefined;
  const message = apiError?.message ?? (error instanceof Error ? error.message : '未知错误');
  const description = (
    <>
      <div>{message}</div>
      {apiError?.requestId ? (
        <div style={{ color: '#888', fontSize: 12, marginTop: 4 }}>请求编号：{apiError.requestId}</div>
      ) : null}
      {apiError?.isNetwork ? <div style={{ color: '#888', fontSize: 12 }}>后端不可用时不会用样例数据代替。</div> : null}
    </>
  );
  return (
    <Alert
      type="error"
      showIcon
      message="操作失败"
      description={description}
      action={
        onRetry ? (
          <a onClick={onRetry} role="button">
            重试
          </a>
        ) : null
      }
      style={{ margin: 16 }}
    />
  );
}

export function PageState({
  loading,
  error,
  empty,
  onRetry,
  children,
}: {
  loading?: boolean;
  error?: unknown;
  empty?: boolean;
  onRetry?: () => void;
  children: ReactNode;
}) {
  if (loading) return <LoadingState />;
  if (error) return <ErrorState error={error} onRetry={onRetry} />;
  if (empty) return <EmptyState />;
  return <>{children}</>;
}
