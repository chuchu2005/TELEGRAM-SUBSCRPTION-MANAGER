/**
 * Integration tests for src/lib/db/mongo-prisma.ts against a real MongoDB.
 * Run with: MONGODB_TEST_URI=mongodb://127.0.0.1:27017/vipbot_test npx vitest run tests/mongo-prisma.integration.test.ts
 * Skipped when MONGODB_TEST_URI is not set. The database is dropped first.
 */
import { MongoClient } from 'mongodb'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const URI = process.env.MONGODB_TEST_URI

describe.skipIf(!URI)('mongo-prisma', () => {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let prisma: any
  let raw: MongoClient

  beforeAll(async () => {
    process.env.MONGODB_URI = URI
    raw = await new MongoClient(URI!).connect()
    await raw.db().dropDatabase()
    await raw.db().collection('User').createIndex({ telegramUserId: 1 }, { unique: true })
    await raw.db().collection('BroadcastLog').createIndex({ messageHash: 1, telegramUserId: 1 }, { unique: true })
    const mod = await import('@/lib/db/mongo-prisma')
    prisma = mod.createMongoPrisma()
  })

  afterAll(async () => {
    await prisma?.$disconnect()
    await raw?.close()
  })

  it('create applies defaults and returns string ids', async () => {
    const u = await prisma.user.create({ data: { telegramUserId: '1', telegramUsername: 'Alice' } })
    expect(u.id).toMatch(/^[0-9a-f]{24}$/)
    expect(u.hasJoinedChannel).toBe(false)
    expect(u.telegramName).toBeNull()
    expect(u.createdAt).toBeInstanceOf(Date)
    expect(u.updatedAt).toBeInstanceOf(Date)
  })

  it('unique violation raises P2002', async () => {
    await expect(prisma.user.create({ data: { telegramUserId: '1' } })).rejects.toMatchObject({ code: 'P2002' })
  })

  it('findUnique / findFirst with OR and insensitive equals', async () => {
    expect((await prisma.user.findUnique({ where: { telegramUserId: '1' } }))?.telegramUsername).toBe('Alice')
    const f = await prisma.user.findFirst({
      where: { OR: [{ telegramUserId: 'nope' }, { telegramUsername: { equals: 'alice', mode: 'insensitive' } }] },
    })
    expect(f?.telegramUserId).toBe('1')
    expect(await prisma.user.findUnique({ where: { telegramUserId: 'missing' } })).toBeNull()
  })

  it('update / updateMany / upsert', async () => {
    const r = await prisma.user.updateMany({ where: { telegramUserId: '1' }, data: { hasJoinedChannel: true } })
    expect(r.count).toBe(1)
    expect((await prisma.user.updateMany({ where: { telegramUserId: 'missing' }, data: { hasJoinedChannel: true } })).count).toBe(0)
    await expect(prisma.user.update({ where: { telegramUserId: 'missing' }, data: { telegramName: 'x' } })).rejects.toMatchObject({ code: 'P2025' })

    const created = await prisma.user.upsert({ where: { telegramUserId: '2' }, update: { telegramName: 'upd' }, create: { telegramUserId: '2', telegramName: 'new' } })
    expect(created.telegramName).toBe('new')
    const updated = await prisma.user.upsert({ where: { telegramUserId: '2' }, update: { telegramName: 'upd' }, create: { telegramUserId: '2', telegramName: 'new' } })
    expect(updated.telegramName).toBe('upd')
    expect(updated.id).toBe(created.id)
    expect(await prisma.user.count()).toBe(2)
  })

  it('increment, update by id', async () => {
    const p = await prisma.promoCode.create({ data: { code: 'CODE1', planType: 'promo', durationDays: 7, expiresAt: new Date(Date.now() + 86400000) } })
    expect(p.usageCount).toBe(0)
    expect(p.perUserLimit).toBe(1)
    const p2 = await prisma.promoCode.update({ where: { id: p.id }, data: { usageCount: { increment: 1 } } })
    expect(p2.usageCount).toBe(1)
    const found = await prisma.promoCode.findFirst({ where: { code: { equals: 'code1', mode: 'insensitive' }, isActive: true, expiresAt: { gt: new Date() } } })
    expect(found?.id).toBe(p.id)
  })

  it('subscriptions: filters, orderBy, select, distinct, skip/take, count, contains', async () => {
    const base = { paystackRef: 'x', amountKobo: 100, planType: 'basic', expiresAt: new Date(Date.now() + 86400000) }
    await prisma.subscription.create({ data: { ...base, telegramUserId: 'A', paystackRef: 'PROMO_CODE1_A_1', amountKobo: 0, planType: 'promo' } })
    await new Promise((r) => setTimeout(r, 5))
    await prisma.subscription.create({ data: { ...base, telegramUserId: 'A', amountKobo: 500000 } })
    await new Promise((r) => setTimeout(r, 5))
    await prisma.subscription.create({ data: { ...base, telegramUserId: 'B', planType: 'trial', amountKobo: 0, expiresAt: new Date(Date.now() - 1000) } })

    const latestA = await prisma.subscription.findFirst({ where: { telegramUserId: 'A' }, orderBy: { createdAt: 'desc' } })
    expect(latestA.amountKobo).toBe(500000)

    const notTrial = await prisma.subscription.findMany({ where: { planType: { not: 'trial' } } })
    expect(notTrial).toHaveLength(2)

    const active = await prisma.subscription.count({ where: { expiresAt: { gt: new Date() }, isRemoved: false } })
    expect(active).toBe(2)

    const distinct = await prisma.subscription.findMany({ select: { telegramUserId: true }, distinct: ['telegramUserId'] })
    expect(distinct.map((d: { telegramUserId: string }) => d.telegramUserId).sort()).toEqual(['A', 'B'])
    expect(Object.keys(distinct[0])).toEqual(['telegramUserId'])

    const page = await prisma.subscription.findMany({ orderBy: { createdAt: 'asc' }, skip: 1, take: 1 })
    expect(page).toHaveLength(1)
    expect(page[0].amountKobo).toBe(500000)

    const redemptions = await prisma.subscription.count({ where: { telegramUserId: 'A', paystackRef: { contains: 'promo_code1_', mode: 'insensitive' } } })
    expect(redemptions).toBe(1)

    const ne = await prisma.subscription.findFirst({ where: { telegramUserId: 'A', id: { not: latestA.id } } })
    expect(ne.planType).toBe('promo')

    const inList = await prisma.subscription.findMany({ where: { telegramUserId: { in: ['B'] } } })
    expect(inList).toHaveLength(1)
  })

  it('aggregate and groupBy', async () => {
    const total = await prisma.subscription.aggregate({ _sum: { amountKobo: true } })
    expect(total._sum.amountKobo).toBe(500100 - 100 + 0)
    const none = await prisma.subscription.aggregate({ where: { telegramUserId: 'nobody' }, _sum: { amountKobo: true } })
    expect(none._sum.amountKobo).toBeNull()

    const byUser = await prisma.subscription.groupBy({ by: ['telegramUserId'] })
    expect(byUser).toHaveLength(2)

    const byPlan = await prisma.subscription.groupBy({ by: ['planType'], _count: { telegramUserId: true } })
    const basic = byPlan.find((g: { planType: string }) => g.planType === 'basic')
    expect(basic._count.telegramUserId).toBe(1)
  })

  it('relations: include mt5Setup, filter by subscription, cascade delete', async () => {
    const sub = await prisma.subscription.findFirst({ where: { telegramUserId: 'A' }, orderBy: { createdAt: 'desc' } })
    const other = await prisma.subscription.findFirst({ where: { telegramUserId: 'A', id: { not: sub.id } } })
    const setup = await prisma.mt5Setup.create({ data: { subscriptionId: other.id, loginAccountNumber: '1', loginAccountPassword: 'p', loginServer: 's' } })
    expect(setup.subscriptionId).toBe(other.id)
    expect(setup.lotSize).toBe(0.01)
    expect(setup.setupStatus).toBe('pending')

    const withSetup = await prisma.subscription.findMany({ where: { telegramUserId: 'A' }, orderBy: { startedAt: 'desc' }, include: { mt5Setup: true } })
    expect(withSetup.find((s: { id: string }) => s.id === other.id).mt5Setup.id).toBe(setup.id)
    expect(withSetup.find((s: { id: string }) => s.id === sub.id).mt5Setup).toBeNull()

    const migrated = await prisma.mt5Setup.findFirst({
      where: { subscription: { telegramUserId: 'A', isRemoved: false, id: { not: sub.id } } },
      orderBy: { createdAt: 'desc' },
    })
    expect(migrated?.id).toBe(setup.id)
    await prisma.mt5Setup.update({ where: { id: setup.id }, data: { subscriptionId: sub.id } })
    expect((await prisma.mt5Setup.findUnique({ where: { subscriptionId: sub.id } }))?.id).toBe(setup.id)

    const viaSetup = await prisma.mt5Setup.findFirst({ where: { id: setup.id }, include: { subscription: true } })
    expect(viaSetup.subscription.id).toBe(sub.id)

    await prisma.subscription.delete({ where: { id: sub.id } })
    expect(await prisma.mt5Setup.count()).toBe(0)
  })

  it('field @map and compound unique', async () => {
    await prisma.conversationState.create({ data: { telegramUserId: '9', step: 'x', expiresAt: new Date(), newPromoAmountKoby: 300000 } })
    const rawDoc = await raw.db().collection('ConversationState').findOne({ telegramUserId: '9' })
    expect(rawDoc?.newPromoAmountKobo).toBe(300000)
    const cs = await prisma.conversationState.findUnique({ where: { telegramUserId: '9' } })
    expect(cs.newPromoAmountKoby).toBe(300000)
    expect(cs.promoIsFree).toBe(false)
    await prisma.conversationState.delete({ where: { telegramUserId: '9' } })
    expect(await prisma.conversationState.findUnique({ where: { telegramUserId: '9' } })).toBeNull()

    await prisma.broadcastLog.create({ data: { messageHash: 'h', telegramUserId: '1' } })
    const log = await prisma.broadcastLog.findUnique({ where: { messageHash_telegramUserId: { messageHash: 'h', telegramUserId: '1' } } })
    expect(log?.sentAt).toBeInstanceOf(Date)
    expect((await prisma.broadcastLog.deleteMany({ where: { sentAt: { lt: new Date(Date.now() + 1000) } } })).count).toBe(1)
  })
})
