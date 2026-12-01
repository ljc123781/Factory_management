import { ReloadOutlined, RightOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import {
  Alert,
  Button,
  Card,
  Col,
  Progress,
  Row,
  Skeleton,
  Space,
  Statistic,
  Table,
  Tag,
  Typography,
  type TableColumnsType,
} from 'antd';
import { Link, useNavigate } from 'react-router-dom';
import { ErrorState } from '../../components/AsyncState';
import { api } from '../../lib/api';
import { formatYuan } from '../../lib/money';
import { OrderStatusTag, formatBusinessDateTime } from './orders/shared';
import type { OrderStatus } from './orders/types';

interface StatusCount {
  status: OrderStatus;
  label: string;
  count: number;
}

interface OrderStats {
  scope: 'ALL_ORDERS';
  totalOrders: number;
  byStatus: StatusCount[];
  calculatedAt: string;
}

interface ProductionProgress {
  totalTasks: number;
  statusCounts: { PENDING: number; IN_PROGRESS: number; COMPLETED: number };
  dispatchedQuantity: number;
  reportedQuantity: number;
  progressBasisPoints: number;
  progressPercent: number;
  calculatedAt: string;
  note: string;
}

interface ProfitRow {
  orderId: string;
  orderNo: string;
  status: OrderStatus;
  createdAt: string;
  salesCents: number;
  purchaseCents: number;
  productionCents: number;
  grossProfitCents: number;
  grossMarginBasisPoints: number;
  grossMarginPercent: number;
}

interface ProfitStats {
  orderCount: number;
  salesCents: number;
  purchaseCents: number;
  productionCents: number;
  grossProfitCents: number;
  grossMarginBasisPoints: number;
  grossMarginPercent: number;
  byOrder: ProfitRow[];
  calculatedAt: string;
  disclaimer: string;
}

const profitColumns: TableColumnsType<ProfitRow> = [
  {
    title: '订单号',
    dataIndex: 'orderNo',
    key: 'orderNo',
    width: 190,
    render: (value: string, row) => <Link to={`/admin/orders/${row.orderId}`}>{value}</Link>,
  },
  {
    title: '状态',
    dataIndex: 'status',
    key: 'status',
    width: 110,
    render: (value: OrderStatus) => <OrderStatusTag status={value} />,
  },
  {
    title: '销售额',
    dataIndex: 'salesCents',
    key: 'salesCents',
    align: 'right',
    render: (value: number) => formatYuan(value),
  },
  {
    title: '采购成本',
    dataIndex: 'purchaseCents',
    key: 'purchaseCents',
    align: 'right',
    render: (value: number) => formatYuan(value),
  },
  {
    title: '生产成本',
    dataIndex: 'productionCents',
    key: 'productionCents',
    align: 'right',
    render: (value: number) => formatYuan(value),
  },
  {
    title: '订单毛利',
    dataIndex: 'grossProfitCents',
    key: 'grossProfitCents',
    align: 'right',
    render: (value: number) => (
      <Typography.Text type={value < 0 ? 'danger' : undefined}>{formatYuan(value)}</Typography.Text>
    ),
  },
  {
    title: '毛利率',
    dataIndex: 'grossMarginPercent',
    key: 'grossMarginPercent',
    align: 'right',
    width: 100,
    render: (value: number) => `${value.toFixed(2)}%`,
  },
];

export default function DashboardPage() {
  const navigate = useNavigate();
  const stats = useQuery({
    queryKey: ['dashboard', 'order-stats'],
    queryFn: () => api.get<{ data: OrderStats }>('/dashboard/order-stats'),
  });
  const progress = useQuery({
    queryKey: ['dashboard', 'production-progress'],
    queryFn: () => api.get<{ data: ProductionProgress }>('/dashboard/production-progress'),
  });
  const profit = useQuery({
    queryKey: ['dashboard', 'profit-stats'],
    queryFn: () => api.get<{ data: ProfitStats }>('/dashboard/profit-stats'),
  });

  const queries = [stats, progress, profit];
  const loading = queries.some((query) => query.isLoading);
  const error = stats.error ?? progress.error ?? profit.error;
  const refresh = () => queries.forEach((query) => void query.refetch());
  const refreshing = queries.some((query) => query.isFetching);

  const orderStats = stats.data?.data;
  const production = progress.data?.data;
  const profitStats = profit.data?.data;
  const totalOrders = orderStats?.totalOrders ?? 0;
  const inProduction = orderStats?.byStatus.find((row) => row.status === 'IN_PRODUCTION')?.count ?? 0;
  const completed = orderStats?.byStatus.find((row) => row.status === 'COMPLETED')?.count ?? 0;

  return (
    <Space direction="vertical" size={20} style={{ width: '100%' }} data-testid="dashboard-page">
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <div>
          <Typography.Title level={3} style={{ margin: 0 }}>
            看板
          </Typography.Title>
          <Typography.Text type="secondary">
            全部订单的真实状态、生产进度与订单毛利汇总；不包含负责人、日期筛选或工时产能。
          </Typography.Text>
        </div>
        <Space>
          {orderStats ? (
            <Typography.Text type="secondary">
              数据时间 {formatBusinessDateTime(orderStats.calculatedAt)}
            </Typography.Text>
          ) : null}
          <Button icon={<ReloadOutlined />} onClick={refresh} loading={refreshing}>
            刷新
          </Button>
        </Space>
      </div>

      {error ? <ErrorState error={error} onRetry={refresh} /> : null}

      {loading ? (
        <Card>
          <Skeleton active paragraph={{ rows: 4 }} />
        </Card>
      ) : orderStats && production && profitStats ? (
        <>
          {totalOrders === 0 ? (
            <Alert
              type="info"
              showIcon
              message="暂无订单数据"
              description="所有统计均为 0；创建订单后，状态、生产进度和毛利会按真实业务记录自动汇总。"
              data-testid="dashboard-empty"
            />
          ) : null}

          <Row gutter={[16, 16]}>
            <Col xs={12} lg={6}>
              <Card size="small">
                <Statistic title="订单总数" value={totalOrders} data-testid="dashboard-kpi-total" />
              </Card>
            </Col>
            <Col xs={12} lg={6}>
              <Card size="small">
                <Statistic title="生产中" value={inProduction} data-testid="dashboard-kpi-production" />
              </Card>
            </Col>
            <Col xs={12} lg={6}>
              <Card size="small">
                <Statistic title="已完成" value={completed} data-testid="dashboard-kpi-completed" />
              </Card>
            </Col>
            <Col xs={12} lg={6}>
              <Card size="small">
                <Statistic
                  title="订单毛利合计"
                  value={formatYuan(profitStats.grossProfitCents)}
                  valueStyle={{ color: profitStats.grossProfitCents < 0 ? '#cf1322' : undefined }}
                  data-testid="dashboard-kpi-profit"
                />
              </Card>
            </Col>
          </Row>

          <Card
            title="订单状态分布"
            extra={<Typography.Text type="secondary">点击状态查看对应订单</Typography.Text>}
            data-testid="dashboard-order-status"
          >
            <Row gutter={[12, 12]}>
              {orderStats.byStatus.map((row) => {
                const share = totalOrders === 0 ? 0 : Math.round((row.count * 1000) / totalOrders) / 10;
                return (
                  <Col xs={12} sm={8} md={6} xl={3} key={row.status}>
                    <Card
                      size="small"
                      hoverable
                      role="button"
                      tabIndex={0}
                      onClick={() => navigate(`/admin/orders?status=${row.status}`)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') {
                          navigate(`/admin/orders?status=${row.status}`);
                        }
                      }}
                      style={{ height: '100%' }}
                      data-testid={`dashboard-status-${row.status}`}
                    >
                      <Space direction="vertical" size={4} style={{ width: '100%' }}>
                        <OrderStatusTag status={row.status} />
                        <Typography.Title level={4} style={{ margin: 0 }}>
                          {row.count}
                        </Typography.Title>
                        <Progress percent={share} showInfo={false} size="small" />
                        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                          {totalOrders === 0 ? '暂无订单' : `占全部 ${share}%`}
                        </Typography.Text>
                      </Space>
                    </Card>
                  </Col>
                );
              })}
            </Row>
          </Card>

          <Row gutter={[16, 16]}>
            <Col xs={24} xl={10}>
              <Card
                title="生产进度"
                extra={
                  <Typography.Text type="secondary">
                    {production.totalTasks} 个任务
                  </Typography.Text>
                }
                style={{ height: '100%' }}
                data-testid="dashboard-production-progress"
              >
                <Space direction="vertical" size={16} style={{ width: '100%' }}>
                  <Progress
                    percent={production.progressPercent}
                    status={production.totalTasks === 0 ? 'normal' : 'active'}
                    format={(percent) => (production.totalTasks === 0 ? '暂无任务' : `${percent}%`)}
                  />
                  <Row gutter={16}>
                    <Col span={12}>
                      <Statistic title="下发数量" value={production.dispatchedQuantity} suffix="件" />
                    </Col>
                    <Col span={12}>
                      <Statistic
                        title="已报工数量"
                        value={production.reportedQuantity}
                        suffix="件"
                        data-testid="dashboard-production-quantities"
                      />
                    </Col>
                  </Row>
                  <Space size={8} wrap>
                    <Tag>待开工 {production.statusCounts.PENDING}</Tag>
                    <Tag color="processing">进行中 {production.statusCounts.IN_PROGRESS}</Tag>
                    <Tag color="success">已完工 {production.statusCounts.COMPLETED}</Tag>
                  </Space>
                  <Alert type="info" showIcon message={production.note} />
                </Space>
              </Card>
            </Col>

            <Col xs={24} xl={14}>
              <Card
                title="利润汇总"
                extra={
                  <Typography.Text type="secondary">
                    共 {profitStats.orderCount} 张订单
                  </Typography.Text>
                }
                style={{ height: '100%' }}
                data-testid="dashboard-profit-summary"
              >
                <Row gutter={[16, 16]}>
                  <Col xs={24} sm={12} lg={6}>
                    <Statistic title="销售额" value={formatYuan(profitStats.salesCents)} />
                  </Col>
                  <Col xs={24} sm={12} lg={6}>
                    <Statistic title="采购成本" value={formatYuan(profitStats.purchaseCents)} />
                  </Col>
                  <Col xs={24} sm={12} lg={6}>
                    <Statistic title="生产成本" value={formatYuan(profitStats.productionCents)} />
                  </Col>
                  <Col xs={24} sm={12} lg={6}>
                    <Statistic
                      title="订单毛利"
                      value={formatYuan(profitStats.grossProfitCents)}
                      valueStyle={{ color: profitStats.grossProfitCents < 0 ? '#cf1322' : undefined }}
                    />
                  </Col>
                </Row>
                <Typography.Paragraph style={{ margin: '16px 0 8px' }}>
                  毛利率{' '}
                  <Typography.Text strong>
                    {profitStats.grossMarginPercent.toFixed(2)}%
                  </Typography.Text>
                  <Typography.Text type="secondary">
                    {' '}
                    （按全部订单合计销售额与毛利计算）
                  </Typography.Text>
                </Typography.Paragraph>
                <Alert type="info" showIcon message={profitStats.disclaimer} />
              </Card>
            </Col>
          </Row>

          <Card
            title="订单毛利明细"
            extra={
              <Link to="/admin/orders">
                <Button type="link" icon={<RightOutlined />}>
                  全部订单
                </Button>
              </Link>
            }
            data-testid="dashboard-profit-table"
          >
            <Table<ProfitRow>
              rowKey="orderId"
              size="small"
              columns={profitColumns}
              dataSource={profitStats.byOrder}
              pagination={{ pageSize: 10, showSizeChanger: false }}
              scroll={{ x: 900 }}
              locale={{ emptyText: '暂无订单数据' }}
            />
          </Card>
        </>
      ) : null}
    </Space>
  );
}
