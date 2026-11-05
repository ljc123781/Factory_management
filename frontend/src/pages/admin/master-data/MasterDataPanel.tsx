import { PlusOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  App,
  Button,
  Card,
  Form,
  Input,
  Modal,
  Popconfirm,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
  type TableColumnsType,
} from 'antd';
import { useEffect, useState } from 'react';
import { ApiError, api } from '../../../lib/api';
import { ErrorState } from '../../../components/AsyncState';

export type MasterResource = 'customers' | 'suppliers' | 'parts' | 'departments' | 'employees';

export interface MasterRow {
  id: string;
  code?: string;
  employeeNo?: string;
  name: string;
  spec?: string;
  unit?: string | null;
  contactName?: string | null;
  phone?: string | null;
  category?: string;
  departmentId?: string;
  department?: { id: string; code: string; name: string; category: string } | null;
  active: boolean;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MasterField {
  name: string;
  label: string;
  required?: boolean;
  max?: number;
  pattern?: RegExp;
  patternMessage?: string;
  placeholder?: string;
  type?: 'text' | 'select';
  options?: { label: string; value: string }[];
  createOnly?: boolean;
  help?: string;
}

interface ListResponse {
  data: MasterRow[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

interface MasterDataPanelProps {
  resource: MasterResource;
  title: string;
  description: string;
  addLabel: string;
  searchPlaceholder: string;
  columns: TableColumnsType<MasterRow>;
  fields: MasterField[];
}

const dateFormatter = new Intl.DateTimeFormat('zh-CN', { dateStyle: 'medium' });

function formatDate(value: string | null | undefined) {
  return value ? dateFormatter.format(new Date(value)) : '—';
}

function nullable(value: unknown) {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  return value;
}

export default function MasterDataPanel({
  resource,
  title,
  description,
  addLabel,
  searchPlaceholder,
  columns,
  fields,
}: MasterDataPanelProps) {
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const [form] = Form.useForm<Record<string, unknown>>();

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);
  const [term, setTerm] = useState('');
  const [search, setSearch] = useState('');
  const [showInactive, setShowInactive] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<MasterRow | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(term.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [term]);

  useEffect(() => {
    setPage(1);
  }, [search, showInactive]);

  const query = useQuery({
    queryKey: ['master-data', resource, page, pageSize, search, showInactive],
    queryFn: () => {
      const params = new URLSearchParams({ page: String(page), pageSize: String(pageSize) });
      if (search) params.set('search', search);
      if (showInactive) params.set('includeInactive', 'true');
      return api.get<ListResponse>(`/${resource}?${params.toString()}`);
    },
  });

  const departmentOptions = useQuery({
    queryKey: ['master-data', 'departments', 'options'],
    queryFn: () => api.get<ListResponse>('/departments?pageSize=100'),
    enabled: resource === 'employees',
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['master-data', resource] });
    if (resource === 'employees' || resource === 'departments') {
      void queryClient.invalidateQueries({ queryKey: ['master-data', 'departments'] });
    }
  };

  const save = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      editing
        ? api.patch<{ data: MasterRow }>(`/${resource}/${editing.id}`, payload)
        : api.post<{ data: MasterRow }>(`/${resource}`, payload),
    onSuccess: () => {
      message.success(editing ? `${title}已更新` : `${title}已新增`);
      setModalOpen(false);
      setEditing(null);
      setFormError(null);
      form.resetFields();
      invalidate();
      if (!editing) setPage(1);
    },
    onError: (error) => {
      const text = error instanceof ApiError ? error.message : '保存失败，请稍后重试';
      setFormError(text);
    },
  });

  const deactivate = useMutation({
    mutationFn: (row: MasterRow) => api.del<{ data: MasterRow }>(`/${resource}/${row.id}`),
    onSuccess: () => {
      message.success(`${title}已停用，历史数据仍保留`);
      invalidate();
      if (page > 1 && (query.data?.data.length ?? 0) === 1) setPage(page - 1);
    },
    onError: (error) => {
      message.error(error instanceof ApiError ? error.message : '停用失败');
    },
  });

  const openCreate = () => {
    setEditing(null);
    setFormError(null);
    form.resetFields();
    setModalOpen(true);
  };

  const openEdit = (row: MasterRow) => {
    setEditing(row);
    setFormError(null);
    form.resetFields();
    form.setFieldsValue({ ...row, category: row.category });
    setModalOpen(true);
  };

  const submit = (values: Record<string, unknown>) => {
    const payload: Record<string, unknown> = {};
    for (const field of fields) {
      if (editing && field.createOnly) continue;
      const value = field.type === 'select' ? values[field.name] : nullable(values[field.name]);
      if (value !== undefined) payload[field.name] = value;
    }
    save.mutate(payload);
  };

  const tableColumns: TableColumnsType<MasterRow> = [
    ...columns,
    {
      title: '状态',
      dataIndex: 'active',
      key: 'active',
      width: 90,
      render: (active: boolean) => <Tag color={active ? 'green' : 'default'}>{active ? '启用' : '已停用'}</Tag>,
    },
    {
      title: '创建时间',
      dataIndex: 'createdAt',
      key: 'createdAt',
      width: 130,
      render: (value: string) => formatDate(value),
    },
    {
      title: '操作',
      key: 'actions',
      width: 150,
      fixed: 'right',
      render: (_, row) => (
        <Space size="small">
          <Button type="link" size="small" disabled={!row.active} onClick={() => openEdit(row)}>
            编辑
          </Button>
          {row.active ? (
            <Popconfirm
              title="确认停用？"
              description="停用后历史数据仍保留，但不能再被新业务引用。"
              okText="停用"
              cancelText="取消"
              okButtonProps={{ danger: true }}
              onConfirm={() => deactivate.mutate(row)}
            >
              <Button type="link" size="small" danger loading={deactivate.isPending}>
                停用
              </Button>
            </Popconfirm>
          ) : (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              不可修改
            </Typography.Text>
          )}
        </Space>
      ),
    },
  ];

  const departmentSelectOptions = (departmentOptions.data?.data ?? []).map((row) => ({
    label: `${row.name}${row.code ? `（${row.code}）` : ''}`,
    value: row.id,
  }));

  const renderField = (field: MasterField) => {
    const disabled = Boolean(editing && field.createOnly);
    if (field.type === 'select') {
      const options = field.name === 'departmentId' ? departmentSelectOptions : field.options;
      return (
        <Select
          disabled={disabled}
          options={options}
          placeholder={field.placeholder ?? `请选择${field.label}`}
          showSearch
          optionFilterProp="label"
        />
      );
    }
    return <Input disabled={disabled} maxLength={field.max} placeholder={field.placeholder} />;
  };

  return (
    <Card>
      <Space direction="vertical" size={16} style={{ width: '100%' }}>
        <div>
          <Typography.Title level={5} style={{ margin: 0 }}>
            {title}
          </Typography.Title>
          <Typography.Paragraph type="secondary" style={{ margin: '4px 0 0' }}>
            {description}
          </Typography.Paragraph>
        </div>

        <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
          <Space wrap>
            <Input
              allowClear
              prefix={<SearchOutlined />}
              placeholder={searchPlaceholder}
              value={term}
              onChange={(event) => setTerm(event.target.value)}
              style={{ width: 260 }}
            />
            <Space size={6}>
              <Switch checked={showInactive} onChange={setShowInactive} />
              <Typography.Text type="secondary">显示已停用</Typography.Text>
            </Space>
            <Button icon={<ReloadOutlined />} onClick={() => void query.refetch()}>
              刷新
            </Button>
          </Space>
          <Button type="primary" icon={<PlusOutlined />} onClick={openCreate}>
            {addLabel}
          </Button>
        </Space>

        {query.error ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <Table<MasterRow>
            rowKey="id"
            size="middle"
            loading={query.isLoading}
            columns={tableColumns}
            dataSource={query.data?.data ?? []}
            scroll={{ x: 900 }}
            locale={{ emptyText: '暂无数据；点击右上角新增，或调整搜索条件。' }}
            pagination={{
              current: page,
              pageSize,
              total: query.data?.pagination.total ?? 0,
              showSizeChanger: true,
              pageSizeOptions: [10, 20, 50, 100],
              showTotal: (total) => `共 ${total} 条`,
              onChange: (nextPage, nextPageSize) => {
                setPage(nextPage);
                setPageSize(nextPageSize);
              },
            }}
          />
        )}
      </Space>

      <Modal
        title={editing ? `编辑${title}` : addLabel}
        open={modalOpen}
        onCancel={() => {
          setModalOpen(false);
          setEditing(null);
          setFormError(null);
        }}
        onOk={() => form.submit()}
        okText="保存"
        cancelText="取消"
        confirmLoading={save.isPending}
        destroyOnHidden
      >
        {formError ? <Alert type="error" showIcon message={formError} style={{ marginBottom: 16 }} /> : null}
        <Form form={form} layout="vertical" onFinish={submit} requiredMark="optional">
          {fields.map((field) => (
            <Form.Item
              key={field.name}
              name={field.name}
              label={field.label}
              extra={field.help}
              rules={[
                ...(field.required ? [{ required: true, message: `请填写${field.label}` }] : []),
                ...(field.max ? [{ max: field.max, message: `${field.label}最多 ${field.max} 个字符` }] : []),
                ...(field.pattern
                  ? [{ pattern: field.pattern, message: field.patternMessage ?? `${field.label}格式不正确` }]
                  : []),
              ]}
            >
              {renderField(field)}
            </Form.Item>
          ))}
        </Form>
      </Modal>
    </Card>
  );
}
