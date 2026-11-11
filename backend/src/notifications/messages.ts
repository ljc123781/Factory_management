export interface NotificationMessage {
  title: string;
  body: string;
}

/**
 * Human-facing notification copy. The event type is the stable key; titles and
 * bodies are snapshots created with the event, so changing these strings later
 * never rewrites existing notifications.
 */
export function notificationMessage(
  type: string,
  orderNo: string,
  customerName: string,
  quantity?: number | null,
): NotificationMessage {
  const suffix = quantity === null || quantity === undefined ? '' : `，数量 ${quantity} 件`;
  switch (type) {
    case 'ORDER_CREATED':
      return { title: '新订单已创建', body: `订单 ${orderNo}（${customerName}）已创建，等待采购。` };
    case 'PURCHASE_CREATED':
      return { title: '采购单已创建', body: `订单 ${orderNo}（${customerName}）已生成采购单${suffix}。` };
    case 'ARRIVAL_RECORDED':
      return { title: '采购到货已登记', body: `订单 ${orderNo}（${customerName}）到货登记${suffix}。` };
    case 'PRODUCTION_DISPATCHED':
      return { title: '生产任务已下发', body: `订单 ${orderNo}（${customerName}）已下发生产${suffix}。` };
    case 'PRODUCTION_REPORTED':
      return { title: '生产报工已提交', body: `订单 ${orderNo}（${customerName}）生产报工${suffix}。` };
    case 'QC_DISPATCHED':
      return { title: '质检任务已下发', body: `订单 ${orderNo}（${customerName}）已下发质检${suffix}。` };
    case 'QC_RECORDED':
      return { title: '质检结果已录入', body: `订单 ${orderNo}（${customerName}）质检结果已录入${suffix}，等待管理员放行。` };
    case 'QC_PASSED':
      return { title: '质检已放行', body: `订单 ${orderNo}（${customerName}）质检已放行${suffix}，可进入包装。` };
    case 'PACKING_DISPATCHED':
      return { title: '包装任务已下发', body: `订单 ${orderNo}（${customerName}）已下发包装${suffix}。` };
    case 'PACKING_RECORDED':
      return { title: '包装登记已提交', body: `订单 ${orderNo}（${customerName}）包装登记${suffix}。` };
    case 'SHIPMENT_TRIGGERED':
      return { title: '发货任务已触发', body: `订单 ${orderNo}（${customerName}）已触发发货${suffix}。` };
    case 'SHIPMENT_RECORDED':
      return { title: '发货已登记', body: `订单 ${orderNo}（${customerName}）发货登记${suffix}。` };
    case 'ORDER_COMPLETED':
      return { title: '订单已完成', body: `订单 ${orderNo}（${customerName}）已足量发货并完成。` };
    default:
      return { title: '订单状态更新', body: `订单 ${orderNo}（${customerName}）有新的业务事件。` };
  }
}
