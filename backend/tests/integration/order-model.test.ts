import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '../../src/common/db.js';
import { seedIdentityData } from '../../src/auth/seed.js';
import { nextOrderNo } from '../../src/orders/order-number.js';
import { assertDatabaseReachable, resetDatabase } from './helper.js';

beforeAll(async () => {
  await assertDatabaseReachable();
});

beforeEach(async () => {
  await resetDatabase();
});

async function fixtures() {
  await seedIdentityData(prisma);
  const admin = await prisma.adminUser.findUniqueOrThrow({
    where: { email: 'admin@factory.local' },
  });
  const customer = await prisma.customer.create({
    data: { code: 'CUS-T12', name: 'T12 客户', contactName: '王经理', phone: '13800000000' },
  });
  const part = await prisma.part.create({
    data: { code: 'PART-T12', name: 'T12 产品', spec: '100x50' },
  });
  return { admin, customer, part };
}

describe('order model', () => {
  it('allocates unique sequential display numbers under concurrency', async () => {
    const { admin, customer } = await fixtures();
    const fixedNow = new Date('2026-11-06T02:00:00.000Z');

    const created = await Promise.all(
      Array.from({ length: 12 }, () =>
        prisma.$transaction(async (tx) => {
          const orderNo = await nextOrderNo(tx, fixedNow);
          return tx.order.create({
            data: {
              orderNo,
              customerId: customer.id,
              customerCode: customer.code,
              customerName: customer.name,
              dueDate: new Date('2026-12-01T00:00:00.000+08:00'),
              createdById: admin.id,
            },
          });
        }),
      ),
    );

    const numbers = created.map((order) => order.orderNo).sort();
    expect(new Set(numbers).size).toBe(12);
    expect(numbers[0]).toBe('ORD-20261106-0001');
    expect(numbers[11]).toBe('ORD-20261106-0012');
    await expect(prisma.order.count()).resolves.toBe(12);
  });

  it('never rewrites customer or product snapshots after master data edits', async () => {
    const { admin, customer, part } = await fixtures();
    const order = await prisma.$transaction(async (tx) => {
      const orderNo = await nextOrderNo(tx, new Date('2026-11-06T02:00:00.000Z'));
      return tx.order.create({
        data: {
          orderNo,
          customerId: customer.id,
          customerCode: customer.code,
          customerName: customer.name,
          customerContactName: customer.contactName,
          customerPhone: customer.phone,
          dueDate: new Date('2026-12-01T00:00:00.000+08:00'),
          createdById: admin.id,
          items: {
            create: {
              partId: part.id,
              productCode: part.code,
              productName: part.name,
              productSpec: part.spec,
              quantity: 100,
              unitPriceCents: 1250,
            },
          },
        },
        include: { items: true },
      });
    });

    await prisma.customer.update({
      where: { id: customer.id },
      data: { name: '改名后的客户', contactName: '李经理' },
    });
    await prisma.part.update({
      where: { id: part.id },
      data: { name: '改名后的产品', spec: '200x80' },
    });

    const reloaded = await prisma.order.findUniqueOrThrow({
      where: { id: order.id },
      include: { items: true },
    });
    expect(reloaded.customerName).toBe('T12 客户');
    expect(reloaded.customerContactName).toBe('王经理');
    expect(reloaded.items[0]?.productName).toBe('T12 产品');
    expect(reloaded.items[0]?.productSpec).toBe('100x50');
    expect(reloaded.items[0]?.unitPriceCents).toBe(1250);
    expect(reloaded.status).toBe('PENDING_PURCHASE');
  });

  it('rejects physical deletion of referenced customers and parts', async () => {
    const { admin, customer, part } = await fixtures();
    await prisma.$transaction(async (tx) => {
      const orderNo = await nextOrderNo(tx, new Date('2026-11-06T02:00:00.000Z'));
      await tx.order.create({
        data: {
          orderNo,
          customerId: customer.id,
          customerCode: customer.code,
          customerName: customer.name,
          dueDate: new Date('2026-12-01T00:00:00.000+08:00'),
          createdById: admin.id,
          items: {
            create: {
              partId: part.id,
              productCode: part.code,
              productName: part.name,
              productSpec: part.spec,
              quantity: 1,
              unitPriceCents: 1,
            },
          },
        },
      });
    });

    await expect(prisma.customer.delete({ where: { id: customer.id } })).rejects.toThrow();
    await expect(prisma.part.delete({ where: { id: part.id } })).rejects.toThrow();
  });

  it('enforces positive quantities and non-negative prices in the database', async () => {
    const { admin, customer, part } = await fixtures();
    const order = await prisma.order.create({
      data: {
        orderNo: 'ORD-20261106-9001',
        customerId: customer.id,
        customerCode: customer.code,
        customerName: customer.name,
        dueDate: new Date('2026-12-01T00:00:00.000+08:00'),
        createdById: admin.id,
      },
    });

    const item = {
      orderId: order.id,
      partId: part.id,
      productCode: part.code,
      productName: part.name,
      productSpec: part.spec,
      quantity: 1,
      unitPriceCents: 0,
    };
    await expect(
      prisma.orderItem.create({ data: { ...item, quantity: 0 } }),
    ).rejects.toThrow();
    await expect(
      prisma.orderItem.create({ data: { ...item, quantity: -1 } }),
    ).rejects.toThrow();
    await expect(
      prisma.orderItem.create({ data: { ...item, unitPriceCents: -1 } }),
    ).rejects.toThrow();
    await expect(prisma.orderItem.create({ data: item })).resolves.toMatchObject({ quantity: 1 });
  });

  it('rejects duplicate display numbers', async () => {
    const { admin, customer } = await fixtures();
    const data = {
      orderNo: 'ORD-20261106-0001',
      customerId: customer.id,
      customerCode: customer.code,
      customerName: customer.name,
      dueDate: new Date('2026-12-01T00:00:00.000+08:00'),
      createdById: admin.id,
    };
    await prisma.order.create({ data });
    await expect(prisma.order.create({ data })).rejects.toThrow();
  });
});
