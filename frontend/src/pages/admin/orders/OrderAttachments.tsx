import {
  DeleteOutlined,
  DownloadOutlined,
  PaperClipOutlined,
  UploadOutlined,
} from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Popconfirm,
  Space,
  Table,
  Tag,
  Typography,
  Upload,
  type TableColumnsType,
} from 'antd';
import { ApiError, api } from '../../../lib/api';
import { formatBusinessDateTime } from './shared';
import type { OrderAttachment } from './types';

const MAX_BYTES = 5 * 1024 * 1024;
const ACCEPT = '.pdf,.png,.jpg,.jpeg,.xlsx';
const ALLOWED_EXTENSIONS = ['pdf', 'png', 'jpg', 'jpeg', 'xlsx'];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}

function fileExtension(name: string): string {
  return name.includes('.') ? name.split('.').pop()!.toLowerCase() : '';
}

export default function OrderAttachments({ orderId }: { orderId: string }) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();

  const query = useQuery({
    queryKey: ['order-attachments', orderId],
    queryFn: () => api.get<{ data: OrderAttachment[] }>(`/orders/${orderId}/attachments`),
    enabled: Boolean(orderId),
  });

  const upload = useMutation({
    mutationFn: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return api.postForm<{ data: OrderAttachment }>(`/orders/${orderId}/attachments`, form);
    },
    onSuccess: async () => {
      message.success('附件已上传');
      await queryClient.invalidateQueries({ queryKey: ['order-attachments', orderId] });
    },
    onError: (error) => {
      message.error(error instanceof ApiError ? error.message : '附件上传失败，请重试');
    },
  });

  const remove = useMutation({
    mutationFn: (attachmentId: string) => api.del(`/orders/${orderId}/attachments/${attachmentId}`),
    onSuccess: async () => {
      message.success('附件已删除（元数据保留删除痕迹）');
      await queryClient.invalidateQueries({ queryKey: ['order-attachments', orderId] });
    },
    onError: (error) => {
      message.error(error instanceof ApiError ? error.message : '删除失败，请重试');
    },
  });

  function beforeUpload(file: File): boolean {
    const extension = fileExtension(file.name);
    if (!ALLOWED_EXTENSIONS.includes(extension)) {
      message.error('仅允许 pdf、png、jpg/jpeg、xlsx 文件');
      return false;
    }
    if (file.size > MAX_BYTES) {
      message.error('附件不能超过 5MB');
      return false;
    }
    upload.mutate(file);
    return false;
  }

  const columns: TableColumnsType<OrderAttachment> = [
    {
      title: '文件名',
      dataIndex: 'originalName',
      render: (name: string) => (
        <Space size={6}>
          <PaperClipOutlined />
          <Typography.Text ellipsis={{ tooltip: name }} style={{ maxWidth: 260 }}>
            {name}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: '类型',
      dataIndex: 'extension',
      width: 80,
      render: (extension: string) => <Tag>{extension.replace('.', '').toUpperCase()}</Tag>,
    },
    {
      title: '大小',
      dataIndex: 'sizeBytes',
      width: 100,
      render: (bytes: number) => formatBytes(bytes),
    },
    {
      title: '上传人',
      dataIndex: 'uploadedBy',
      width: 190,
      render: (uploadedBy: OrderAttachment['uploadedBy']) =>
        uploadedBy ? `${uploadedBy.name}（${uploadedBy.email}）` : '—',
    },
    {
      title: '上传时间',
      dataIndex: 'createdAt',
      width: 180,
      render: (value: string) => formatBusinessDateTime(value),
    },
    {
      title: '操作',
      key: 'actions',
      width: 150,
      render: (_, record) => (
        <Space size={4}>
          <Button
            size="small"
            type="link"
            icon={<DownloadOutlined />}
            href={record.downloadUrl}
            target="_blank"
            rel="noreferrer"
          >
            下载
          </Button>
          <Popconfirm
            title="删除这个附件？"
            description="列表和下载会立即失效，审计记录保留。"
            okText="删除"
            cancelText="取消"
            onConfirm={() => remove.mutate(record.id)}
          >
            <Button size="small" type="link" danger icon={<DeleteOutlined />} loading={remove.isPending}>
              删除
            </Button>
          </Popconfirm>
        </Space>
      ),
    },
  ];

  return (
    <Card
      title="附件"
      data-testid="order-attachments"
      extra={
        <Upload
          accept={ACCEPT}
          showUploadList={false}
          beforeUpload={beforeUpload}
          disabled={upload.isPending}
        >
          <Button icon={<UploadOutlined />} loading={upload.isPending} data-testid="attachment-upload">
            上传附件
          </Button>
        </Upload>
      }
    >
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 12 }}
        message="仅存档不解析"
        description="允许 PDF、PNG、JPG/JPEG、XLSX，单个不超过 5MB；服务端校验扩展名、MIME 与文件头。附件仅管理员可访问，删除保留元数据与审计痕迹。"
      />
      {query.isError && (
        <Alert
          type="error"
          showIcon
          style={{ marginBottom: 12 }}
          message="附件列表加载失败"
          description={query.error instanceof ApiError ? query.error.message : '请刷新后重试'}
        />
      )}
      <Table<OrderAttachment>
        rowKey="id"
        size="small"
        data-testid="attachment-list"
        loading={query.isLoading}
        columns={columns}
        dataSource={query.data?.data ?? []}
        pagination={false}
        scroll={{ x: 900 }}
        locale={{ emptyText: '暂无附件' }}
      />
    </Card>
  );
}
