import { Alert, Card, Tabs, Tag, Typography, type TableColumnsType } from 'antd';
import MasterDataPanel, { type MasterField, type MasterRow } from './master-data/MasterDataPanel';

const codePattern = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const codeField = (name: string, label: string): MasterField => ({
  name,
  label,
  required: true,
  max: 40,
  pattern: codePattern,
  patternMessage: '只能以字母或数字开头，仅含字母、数字、点、下划线或短横线',
  placeholder: `如 ${name === 'employeeNo' ? 'EMP-PA-003' : 'C-001'}`,
  createOnly: true,
});

const nameField: MasterField = { name: 'name', label: '名称', required: true, max: 100 };

const customerFields: MasterField[] = [
  codeField('code', '客户编码'),
  nameField,
  { name: 'contactName', label: '联系人', max: 60 },
  { name: 'phone', label: '联系方式', max: 40 },
];
const supplierFields: MasterField[] = [
  codeField('code', '供应商编码'),
  nameField,
  { name: 'contactName', label: '联系人', max: 60 },
  { name: 'phone', label: '联系方式', max: 40 },
];
const partFields: MasterField[] = [
  codeField('code', '配件编码'),
  nameField,
  { name: 'spec', label: '规格', required: true, max: 100, placeholder: '如 M10×30' },
  { name: 'unit', label: '单位', max: 20, placeholder: '如 件 / 米' },
];
const departmentFields: MasterField[] = [
  codeField('code', '部门编码'),
  nameField,
  {
    name: 'category',
    label: '部门类别',
    required: true,
    type: 'select',
    createOnly: true,
    options: [
      { label: '生产', value: 'PRODUCTION' },
      { label: '物流', value: 'LOGISTICS' },
      { label: '品控', value: 'QC' },
      { label: '包装', value: 'PACKAGING' },
    ],
  },
];
const employeeFields: MasterField[] = [
  codeField('employeeNo', '工号'),
  nameField,
  { name: 'phone', label: '联系方式', max: 40 },
  { name: 'departmentId', label: '所属部门', required: true, type: 'select' },
];

const categoryLabels: Record<string, string> = {
  PRODUCTION: '生产',
  LOGISTICS: '物流',
  QC: '品控',
  PACKAGING: '包装',
};

const categoryColors: Record<string, string> = {
  PRODUCTION: 'blue',
  LOGISTICS: 'geekblue',
  QC: 'purple',
  PACKAGING: 'gold',
};

const codeColumn = (title: string, key: 'code' | 'employeeNo' = 'code'): TableColumnsType<MasterRow>[number] => ({
  title,
  dataIndex: key,
  key,
  width: 150,
  render: (value: string) => <Typography.Text code>{value}</Typography.Text>,
});

const customerColumns: TableColumnsType<MasterRow> = [
  codeColumn('客户编码'),
  { title: '客户名称', dataIndex: 'name', key: 'name', width: 220 },
  { title: '联系人', dataIndex: 'contactName', key: 'contactName', width: 130, render: (v) => v || '—' },
  { title: '联系方式', dataIndex: 'phone', key: 'phone', width: 150, render: (v) => v || '—' },
];

const supplierColumns: TableColumnsType<MasterRow> = [
  codeColumn('供应商编码'),
  { title: '供应商名称', dataIndex: 'name', key: 'name', width: 220 },
  { title: '联系人', dataIndex: 'contactName', key: 'contactName', width: 130, render: (v) => v || '—' },
  { title: '联系方式', dataIndex: 'phone', key: 'phone', width: 150, render: (v) => v || '—' },
];

const partColumns: TableColumnsType<MasterRow> = [
  codeColumn('配件编码'),
  { title: '配件名称', dataIndex: 'name', key: 'name', width: 200 },
  { title: '规格', dataIndex: 'spec', key: 'spec', width: 180 },
  { title: '单位', dataIndex: 'unit', key: 'unit', width: 90, render: (v) => v || '—' },
];

const departmentColumns: TableColumnsType<MasterRow> = [
  codeColumn('部门编码'),
  { title: '部门名称', dataIndex: 'name', key: 'name', width: 200 },
  {
    title: '类别',
    dataIndex: 'category',
    key: 'category',
    width: 110,
    render: (value: string) => <Tag color={categoryColors[value] ?? 'default'}>{categoryLabels[value] ?? value}</Tag>,
  },
];

const employeeColumns: TableColumnsType<MasterRow> = [
  codeColumn('工号', 'employeeNo'),
  { title: '姓名', dataIndex: 'name', key: 'name', width: 140 },
  {
    title: '所属部门',
    key: 'department',
    width: 200,
    render: (_, row) => row.department?.name ?? '—',
  },
  { title: '联系方式', dataIndex: 'phone', key: 'phone', width: 150, render: (v) => v || '—' },
];

export default function MasterDataPage() {
  return (
    <Card>
      <Typography.Title level={4} style={{ marginTop: 0 }}>
        基础数据
      </Typography.Title>
      <Typography.Paragraph type="secondary">
        维护客户、供应商、配件、部门与员工。编码与名称用于业务引用，停用不会删除历史；被订单、采购等业务引用的数据不能物理删除。
      </Typography.Paragraph>
      <Alert
        type="info"
        showIcon
        style={{ marginBottom: 16 }}
        message="停用规则"
        description="停用后默认列表不再显示，新建采购、订单或任务时无法选择；历史单据仍保留创建时的名称与规格快照。部门仍有员工或账号时不能停用。"
      />
      <Tabs
        destroyOnHidden
        items={[
          {
            key: 'customers',
            label: '客户',
            children: (
              <MasterDataPanel
                resource="customers"
                title="客户"
                description="客户名称唯一；改名不会改写历史订单中的客户名称快照。"
                addLabel="新增客户"
                searchPlaceholder="搜索客户编码、名称、联系人或电话"
                columns={customerColumns}
                fields={customerFields}
              />
            ),
          },
          {
            key: 'suppliers',
            label: '供应商',
            children: (
              <MasterDataPanel
                resource="suppliers"
                title="供应商"
                description="M 阶段采购时手选有效供应商；不做默认供应商或多供应商集合。"
                addLabel="新增供应商"
                searchPlaceholder="搜索供应商编码、名称、联系人或电话"
                columns={supplierColumns}
                fields={supplierFields}
              />
            ),
          },
          {
            key: 'parts',
            label: '配件',
            children: (
              <MasterDataPanel
                resource="parts"
                title="配件"
                description="同一名称 + 规格视为同一种配件；不同规格可共存。"
                addLabel="新增配件"
                searchPlaceholder="搜索配件编码、名称或规格"
                columns={partColumns}
                fields={partFields}
              />
            ),
          },
          {
            key: 'departments',
            label: '部门',
            children: (
              <MasterDataPanel
                resource="departments"
                title="部门"
                description="部门类别创建后不可修改；有员工或登录账号的部门不能停用。"
                addLabel="新增部门"
                searchPlaceholder="搜索部门编码或名称"
                columns={departmentColumns}
                fields={departmentFields}
              />
            ),
          },
          {
            key: 'employees',
            label: '员工',
            children: (
              <MasterDataPanel
                resource="employees"
                title="员工"
                description="员工是业务人员主数据，不是登录账号；只能加入启用中的部门。"
                addLabel="新增员工"
                searchPlaceholder="搜索工号、姓名或电话"
                columns={employeeColumns}
                fields={employeeFields}
              />
            ),
          },
        ]}
      />
    </Card>
  );
}
