/**
 * A small Prisma-compatible client built on the official `mongodb` driver.
 *
 * Why: Prisma 6's MongoDB connector needs a native query engine that cannot
 * run on Cloudflare Workers, so it only worked there through Prisma
 * Accelerate. This module talks to MongoDB directly (Workers supports the
 * driver via `nodejs_compat`) and implements just the subset of the Prisma
 * Client API this app uses, so call sites stay unchanged.
 *
 * Supported: findUnique, findUniqueOrThrow, findFirst, findFirstOrThrow,
 * findMany, create, update, updateMany, upsert, delete, deleteMany, count,
 * aggregate, groupBy. Filters: equals, not, in, notIn, lt, lte, gt, gte,
 * contains, startsWith, endsWith, mode: 'insensitive', AND / OR / NOT, and
 * to-one relation filters (Mt5Setup.subscription). Options: select, include
 * (Subscription.mt5Setup, Mt5Setup.subscription), orderBy, skip, take,
 * distinct. Update ops: set, increment, decrement, multiply, divide.
 *
 * The schema metadata below must be kept in sync with prisma/schema.prisma.
 */
import { MongoClient, ObjectId, type Db, type Document, type Filter } from 'mongodb'

// ---------------------------------------------------------------------------
// Schema metadata (mirror of prisma/schema.prisma)
// ---------------------------------------------------------------------------

type Relation = {
  model: string
  /** Field on this model holding the foreign key, or null if the FK lives on the other side */
  localField: string | null
  /** Field on the other model holding the foreign key (when localField is null) */
  foreignField: string | null
  /** Delete related rows when a row of this model is deleted */
  cascadeOnDelete?: boolean
}

type ModelMeta = {
  collection: string
  fields: string[]
  objectIdFields: string[]
  /** Prisma field name -> MongoDB field name, when they differ */
  map?: Record<string, string>
  defaults: Record<string, () => unknown>
  updatedAt: string[]
  relations?: Record<string, Relation>
}

const now = () => new Date()

const MODELS: Record<string, ModelMeta> = {
  promoCode: {
    collection: 'PromoCode',
    fields: ['id', 'code', 'name', 'planType', 'durationDays', 'hasCopierAccess', 'isFree', 'amountKobo', 'expiresAt', 'usageLimit', 'usageCount', 'perUserLimit', 'createdBy', 'isActive', 'createdAt', 'updatedAt'],
    objectIdFields: ['id'],
    defaults: { hasCopierAccess: () => false, isFree: () => false, usageCount: () => 0, perUserLimit: () => 1, createdBy: () => 'admin', isActive: () => true, createdAt: now },
    updatedAt: ['updatedAt'],
  },
  subscription: {
    collection: 'Subscription',
    fields: ['id', 'telegramUserId', 'telegramUsername', 'telegramName', 'paystackRef', 'customerEmail', 'amountKobo', 'planType', 'hasCopierAccess', 'startedAt', 'expiresAt', 'isRemoved', 'removedAt', 'inviteLinkUsed', 'createdAt', 'updatedAt'],
    objectIdFields: ['id'],
    defaults: { hasCopierAccess: () => false, startedAt: now, isRemoved: () => false, createdAt: now },
    updatedAt: ['updatedAt'],
    relations: {
      mt5Setup: { model: 'mt5Setup', localField: null, foreignField: 'subscriptionId', cascadeOnDelete: true },
    },
  },
  mt5Setup: {
    collection: 'Mt5Setup',
    fields: ['id', 'subscriptionId', 'loginAccountNumber', 'loginAccountPassword', 'loginServer', 'regionId', 'metacopierAccountId', 'metacopierCopierId', 'metacopierAccountIndex', 'lotSize', 'copierMultiplier', 'maxLotSize', 'maximumLot', 'maxOpenPositions', 'copyStopLoss', 'copyTakeProfit', 'tp2Enabled', 'setupStatus', 'statusMessage', 'createdAt', 'updatedAt'],
    objectIdFields: ['id', 'subscriptionId'],
    defaults: { regionId: () => 2, metacopierAccountIndex: () => 0, lotSize: () => 0.01, copierMultiplier: () => 1.0, maxLotSize: () => 0.02, maximumLot: () => 0.2, maxOpenPositions: () => 8, copyStopLoss: () => true, copyTakeProfit: () => true, tp2Enabled: () => false, setupStatus: () => 'pending', createdAt: now },
    updatedAt: ['updatedAt'],
    relations: {
      subscription: { model: 'subscription', localField: 'subscriptionId', foreignField: null },
    },
  },
  conversationState: {
    collection: 'ConversationState',
    fields: ['id', 'telegramUserId', 'step', 'accountNumber', 'password', 'server', 'promoCode', 'promoName', 'promoPlanType', 'promoDurationDays', 'promoIsFree', 'promoAmountKobo', 'promoHasCopier', 'promoExpiresAt', 'newPromoPlanType', 'newPromoDurationDays', 'newPromoIsFree', 'newPromoHasCopier', 'newPromoDisplayName', 'newPromoExpiresAt', 'newPromoUsageLimit', 'newPromoAwaitingCustomInput', 'newPromoCustomInputType', 'newPromoCode', 'newPromoAmountKoby', 'createdAt', 'updatedAt', 'expiresAt'],
    objectIdFields: ['id'],
    map: { newPromoAmountKoby: 'newPromoAmountKobo' },
    defaults: { promoIsFree: () => false, promoHasCopier: () => false, createdAt: now },
    updatedAt: ['updatedAt'],
  },
  user: {
    collection: 'User',
    fields: ['id', 'telegramUserId', 'telegramUsername', 'telegramName', 'hasJoinedChannel', 'createdAt', 'updatedAt'],
    objectIdFields: ['id'],
    defaults: { hasJoinedChannel: () => false, createdAt: now },
    updatedAt: ['updatedAt'],
  },
  referral: {
    collection: 'Referral',
    fields: ['id', 'referrerId', 'referredUserId', 'referredUsername', 'referredName', 'hasJoined', 'planType', 'rewardStatus', 'rewardGrantedAt', 'countedTowardsReward', 'createdAt', 'updatedAt'],
    objectIdFields: ['id'],
    defaults: { hasJoined: () => false, rewardStatus: () => 'pending', countedTowardsReward: () => true, createdAt: now },
    updatedAt: ['updatedAt'],
  },
  referralReward: {
    collection: 'ReferralReward',
    fields: ['id', 'referrerId', 'totalReferrals', 'rewardPlanType', 'rewardExpiry', 'isActive', 'createdAt', 'updatedAt'],
    objectIdFields: ['id'],
    defaults: { totalReferrals: () => 0, isActive: () => true, createdAt: now },
    updatedAt: ['updatedAt'],
  },
  broadcastLog: {
    collection: 'BroadcastLog',
    fields: ['id', 'messageHash', 'telegramUserId', 'sentAt', 'message', 'messageHour', 'action'],
    objectIdFields: ['id'],
    defaults: { sentAt: now },
    updatedAt: [],
  },
}

// ---------------------------------------------------------------------------
// Connection management
// ---------------------------------------------------------------------------

function getConnectionString(): string {
  const candidates = [process.env.MONGODB_URI, process.env.DIRECT_DATABASE_URL, process.env.DATABASE_URL]
  const uri = candidates.find((u) => u && /^mongodb(\+srv)?:\/\//.test(u))
  if (!uri) {
    throw new Error('No MongoDB connection string. Set MONGODB_URI (mongodb:// or mongodb+srv://).')
  }
  return uri
}

function newClient(): MongoClient {
  return new MongoClient(getConnectionString(), {
    maxPoolSize: 5,
    minPoolSize: 0,
    serverSelectionTimeoutMS: 10_000,
    connectTimeoutMS: 10_000,
  })
}

// On Cloudflare Workers a socket opened while handling one request cannot be
// used by another request, so each request gets its own client, keyed by the
// request's ExecutionContext. Elsewhere (Node scripts, tests) one client is shared.
const clientsByRequest = new WeakMap<object, Promise<MongoClient>>()
let sharedClient: Promise<MongoClient> | null = null

async function getRequestContext(): Promise<{ ctx: { waitUntil(p: Promise<unknown>): void } } | null> {
  try {
    const mod = await import('@opennextjs/cloudflare')
    const cf = mod.getCloudflareContext()
    return cf?.ctx ? (cf as unknown as { ctx: { waitUntil(p: Promise<unknown>): void } }) : null
  } catch {
    return null
  }
}

async function getDb(): Promise<Db> {
  const cf = await getRequestContext()
  if (cf) {
    let p = clientsByRequest.get(cf.ctx)
    if (!p) {
      p = newClient().connect()
      clientsByRequest.set(cf.ctx, p)
      p.catch(() => clientsByRequest.delete(cf.ctx))
    }
    return (await p).db()
  }
  if (!sharedClient) {
    sharedClient = newClient().connect()
    sharedClient.catch(() => { sharedClient = null })
  }
  return (await sharedClient).db()
}

// ---------------------------------------------------------------------------
// Errors (mimic Prisma's error codes that callers may check)
// ---------------------------------------------------------------------------

export class MongoPrismaError extends Error {
  code: string
  constructor(code: string, message: string) {
    super(message)
    this.code = code
    this.name = 'PrismaClientKnownRequestError'
  }
}

function wrapWriteError(err: unknown, model: string): never {
  const e = err as { code?: number; message?: string }
  if (e?.code === 11000) {
    throw new MongoPrismaError('P2002', `Unique constraint failed on ${model}: ${e.message}`)
  }
  throw err
}

// ---------------------------------------------------------------------------
// Value / field translation
// ---------------------------------------------------------------------------

const dbField = (meta: ModelMeta, field: string) => (field === 'id' ? '_id' : meta.map?.[field] ?? field)

function toObjectId(v: unknown): unknown {
  if (v instanceof ObjectId) return v
  if (typeof v === 'string' && ObjectId.isValid(v) && v.length === 24) return new ObjectId(v)
  return v
}

function convertValue(meta: ModelMeta, field: string, v: unknown): unknown {
  if (!meta.objectIdFields.includes(field)) return v
  return Array.isArray(v) ? v.map(toObjectId) : toObjectId(v)
}

function escapeRegex(s: string) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** Read a MongoDB document back into the Prisma shape. */
function fromDoc(meta: ModelMeta, doc: Document | null): Record<string, unknown> | null {
  if (!doc) return null
  const out: Record<string, unknown> = {}
  for (const f of meta.fields) {
    let v = doc[dbField(meta, f)]
    if (v instanceof ObjectId) v = v.toHexString()
    out[f] = v === undefined ? null : v
  }
  return out
}

// ---------------------------------------------------------------------------
// Where-clause translation
// ---------------------------------------------------------------------------

const OPERATOR_KEYS = new Set(['equals', 'not', 'in', 'notIn', 'lt', 'lte', 'gt', 'gte', 'contains', 'startsWith', 'endsWith', 'mode'])

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !(v instanceof Date) && !(v instanceof ObjectId) && !Array.isArray(v)
}

function isOperatorObject(v: unknown): v is Record<string, unknown> {
  return isPlainObject(v) && Object.keys(v).length > 0 && Object.keys(v).every((k) => OPERATOR_KEYS.has(k))
}

function scalarCondition(meta: ModelMeta, field: string, cond: unknown): unknown {
  if (!isOperatorObject(cond)) return convertValue(meta, field, cond)

  const insensitive = cond.mode === 'insensitive'
  const out: Record<string, unknown> = {}
  const regex = (pattern: string) => new RegExp(pattern, insensitive ? 'i' : '')

  for (const [op, raw] of Object.entries(cond)) {
    if (op === 'mode' || raw === undefined) continue
    const val = convertValue(meta, field, raw)
    switch (op) {
      case 'equals':
        if (insensitive && typeof val === 'string') out.$regex = regex(`^${escapeRegex(val)}$`)
        else out.$eq = val
        break
      case 'not':
        if (isOperatorObject(raw)) out.$not = scalarCondition(meta, field, raw)
        else if (insensitive && typeof val === 'string') out.$not = regex(`^${escapeRegex(val)}$`)
        else out.$ne = val
        break
      case 'in': out.$in = val; break
      case 'notIn': out.$nin = val; break
      case 'lt': out.$lt = val; break
      case 'lte': out.$lte = val; break
      case 'gt': out.$gt = val; break
      case 'gte': out.$gte = val; break
      case 'contains': out.$regex = regex(escapeRegex(String(val))); break
      case 'startsWith': out.$regex = regex(`^${escapeRegex(String(val))}`); break
      case 'endsWith': out.$regex = regex(`${escapeRegex(String(val))}$`); break
    }
  }
  return out
}

async function buildFilter(db: Db, model: string, where: Record<string, unknown> | undefined): Promise<Filter<Document>> {
  if (!where) return {}
  const meta = MODELS[model]
  const and: Filter<Document>[] = []

  for (const [key, value] of Object.entries(where)) {
    if (value === undefined) continue

    if (key === 'AND' || key === 'OR' || key === 'NOT') {
      const list = Array.isArray(value) ? value : [value]
      const parts = await Promise.all(list.map((w) => buildFilter(db, model, w as Record<string, unknown>)))
      if (key === 'AND') and.push(...parts)
      else if (key === 'OR') and.push({ $or: parts.length ? parts : [{ _id: { $exists: false } }] })
      else and.push({ $nor: parts })
      continue
    }

    const rel = meta.relations?.[key]
    if (rel) {
      and.push(await relationFilter(db, meta, rel, value))
      continue
    }

    if (meta.fields.includes(key)) {
      and.push({ [dbField(meta, key)]: scalarCondition(meta, key, value) })
      continue
    }

    // Compound unique input, e.g. { messageHash_telegramUserId: { messageHash, telegramUserId } }
    if (isPlainObject(value) && key.includes('_')) {
      and.push(await buildFilter(db, model, value))
      continue
    }

    throw new Error(`[mongo-prisma] Unknown field "${key}" on model ${model}`)
  }

  if (and.length === 0) return {}
  if (and.length === 1) return and[0]
  return { $and: and }
}

/** Translate a to-one relation filter (`{ subscription: {...} }` or `{ subscription: { is: {...} } }`). */
async function relationFilter(db: Db, meta: ModelMeta, rel: Relation, value: unknown): Promise<Filter<Document>> {
  let negate = false
  let inner = value as Record<string, unknown> | null
  if (isPlainObject(inner) && ('is' in inner || 'isNot' in inner)) {
    negate = 'isNot' in inner
    inner = (negate ? inner.isNot : inner.is) as Record<string, unknown> | null
  }

  const other = MODELS[rel.model]
  if (rel.localField) {
    // FK on this side: find matching related ids, then filter our FK.
    const local = dbField(meta, rel.localField)
    if (inner === null) return negate ? { [local]: { $ne: null } } : { [local]: null }
    const ids = (await db.collection(other.collection).find(await buildFilter(db, rel.model, inner), { projection: { _id: 1 } }).toArray()).map((d) => d._id)
    return { [local]: negate ? { $nin: ids } : { $in: ids } }
  }

  // FK on the other side: find matching related rows, collect their FK values.
  const foreign = dbField(other, rel.foreignField!)
  const filter = inner === null ? {} : await buildFilter(db, rel.model, inner)
  const ids = (await db.collection(other.collection).find(filter, { projection: { [foreign]: 1 } }).toArray()).map((d) => d[foreign])
  const wantMatch = inner === null ? negate : !negate
  return { _id: wantMatch ? { $in: ids } : { $nin: ids } }
}

// ---------------------------------------------------------------------------
// Data (create / update) translation
// ---------------------------------------------------------------------------

function buildInsertDoc(model: string, data: Record<string, unknown>): Document {
  const meta = MODELS[model]
  const doc: Document = {}
  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue
    if (!meta.fields.includes(k)) throw new Error(`[mongo-prisma] Unknown field "${k}" on model ${model}`)
    if (k === 'id' && v == null) continue
    doc[dbField(meta, k)] = convertValue(meta, k, v)
  }
  for (const [k, def] of Object.entries(meta.defaults)) {
    const f = dbField(meta, k)
    if (doc[f] === undefined) doc[f] = def()
  }
  for (const f of meta.updatedAt) {
    if (doc[dbField(meta, f)] === undefined) doc[dbField(meta, f)] = new Date()
  }
  // Prisma stores explicit nulls for unset optional scalars on create; keep the doc lean and
  // let fromDoc() fill nulls on read instead.
  return doc
}

function buildUpdate(model: string, data: Record<string, unknown>): Document {
  const meta = MODELS[model]
  const $set: Document = {}
  const $inc: Document = {}
  const $mul: Document = {}

  for (const [k, v] of Object.entries(data)) {
    if (v === undefined) continue
    if (!meta.fields.includes(k)) throw new Error(`[mongo-prisma] Unknown field "${k}" on model ${model}`)
    const f = dbField(meta, k)
    if (isPlainObject(v) && ['set', 'increment', 'decrement', 'multiply', 'divide'].some((op) => op in v)) {
      if ('set' in v) $set[f] = convertValue(meta, k, v.set)
      if ('increment' in v) $inc[f] = v.increment
      if ('decrement' in v) $inc[f] = -(v.decrement as number)
      if ('multiply' in v) $mul[f] = v.multiply
      if ('divide' in v) $mul[f] = 1 / (v.divide as number)
    } else {
      $set[f] = convertValue(meta, k, v)
    }
  }
  for (const f of meta.updatedAt) {
    const df = dbField(meta, f)
    if ($set[df] === undefined) $set[df] = new Date()
  }

  const update: Document = {}
  if (Object.keys($set).length) update.$set = $set
  if (Object.keys($inc).length) update.$inc = $inc
  if (Object.keys($mul).length) update.$mul = $mul
  return update
}

// ---------------------------------------------------------------------------
// Result shaping (select / include)
// ---------------------------------------------------------------------------

type QueryArgs = {
  where?: Record<string, unknown>
  select?: Record<string, unknown>
  include?: Record<string, unknown>
  orderBy?: Record<string, 'asc' | 'desc'> | Record<string, 'asc' | 'desc'>[]
  skip?: number
  take?: number
  distinct?: string[] | string
}

async function shape(db: Db, model: string, rows: Record<string, unknown>[], args: QueryArgs): Promise<Record<string, unknown>[]> {
  const meta = MODELS[model]
  const relSpec: Record<string, unknown> = {}
  if (args.include) Object.assign(relSpec, args.include)
  if (args.select) {
    for (const [k, v] of Object.entries(args.select)) if (meta.relations?.[k]) relSpec[k] = v
  }

  for (const [relName, spec] of Object.entries(relSpec)) {
    if (!spec) continue
    const rel = meta.relations?.[relName]
    if (!rel) throw new Error(`[mongo-prisma] Unknown relation "${relName}" on model ${model}`)
    const other = MODELS[rel.model]
    const nested: QueryArgs = isPlainObject(spec) ? (spec as QueryArgs) : {}

    if (rel.localField) {
      const ids = rows.map((r) => r[rel.localField!]).filter(Boolean).map(toObjectId) as ObjectId[]
      const related = (await db.collection(other.collection).find({ _id: { $in: ids } }).toArray()).map((d) => fromDoc(other, d)!)
      const shaped = await shape(db, rel.model, related, nested)
      const byId = new Map(shaped.map((r, i) => [related[i].id, r]))
      for (const r of rows) r[relName] = byId.get(r[rel.localField!] as string) ?? null
    } else {
      const fk = dbField(other, rel.foreignField!)
      const ids = rows.map((r) => toObjectId(r.id))
      const related = (await db.collection(other.collection).find({ [fk]: { $in: ids } }).toArray()).map((d) => fromDoc(other, d)!)
      const shaped = await shape(db, rel.model, related, nested)
      const byFk = new Map(shaped.map((r, i) => [related[i][rel.foreignField!] as string, r]))
      for (const r of rows) r[relName] = byFk.get(r.id as string) ?? null
    }
  }

  if (args.select) {
    return rows.map((r) => {
      const out: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(args.select!)) if (v) out[k] = r[k]
      return out
    })
  }
  return rows
}

function toSort(meta: ModelMeta, orderBy: QueryArgs['orderBy']): [string, 1 | -1][] {
  if (!orderBy) return []
  const list = Array.isArray(orderBy) ? orderBy : [orderBy]
  const sort: [string, 1 | -1][] = []
  for (const o of list) for (const [k, dir] of Object.entries(o)) sort.push([dbField(meta, k), dir === 'desc' ? -1 : 1])
  return sort
}

// ---------------------------------------------------------------------------
// Model delegate
// ---------------------------------------------------------------------------

function createDelegate(model: string) {
  const meta = MODELS[model]
  const col = async () => {
    const db = await getDb()
    return { db, c: db.collection(meta.collection) }
  }

  async function findMany(args: QueryArgs = {}) {
    const { db, c } = await col()
    const filter = await buildFilter(db, model, args.where)
    let cursor = c.find(filter)
    const sort = toSort(meta, args.orderBy)
    if (sort.length) cursor = cursor.sort(sort)

    const distinct = args.distinct ? (Array.isArray(args.distinct) ? args.distinct : [args.distinct]) : null
    if (!distinct) {
      if (args.skip) cursor = cursor.skip(args.skip)
      if (args.take !== undefined) cursor = cursor.limit(Math.abs(args.take))
    }
    let rows = (await cursor.toArray()).map((d) => fromDoc(meta, d)!)

    if (distinct) {
      // Prisma also applies distinct in memory, before skip/take.
      const seen = new Set<string>()
      rows = rows.filter((r) => {
        const key = JSON.stringify(distinct.map((f) => r[f]))
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
      const start = args.skip ?? 0
      rows = rows.slice(start, args.take !== undefined ? start + Math.abs(args.take) : undefined)
    }
    return shape(db, model, rows, args)
  }

  async function findFirst(args: QueryArgs = {}) {
    const rows = await findMany({ ...args, take: 1 })
    return rows[0] ?? null
  }

  async function orThrow<T>(p: Promise<T | null>): Promise<T> {
    const r = await p
    if (!r) throw new MongoPrismaError('P2025', `No ${model} found`)
    return r
  }

  async function create(args: { data: Record<string, unknown>; select?: QueryArgs['select']; include?: QueryArgs['include'] }) {
    const { db, c } = await col()
    const doc = buildInsertDoc(model, args.data)
    try {
      const res = await c.insertOne(doc)
      doc._id = res.insertedId
    } catch (err) {
      wrapWriteError(err, model)
    }
    return (await shape(db, model, [fromDoc(meta, doc)!], args))[0]
  }

  async function update(args: { where: Record<string, unknown>; data: Record<string, unknown>; select?: QueryArgs['select']; include?: QueryArgs['include'] }) {
    const { db, c } = await col()
    const filter = await buildFilter(db, model, args.where)
    let doc: Document | null
    try {
      doc = await c.findOneAndUpdate(filter, buildUpdate(model, args.data), { returnDocument: 'after' })
    } catch (err) {
      wrapWriteError(err, model)
    }
    if (!doc) throw new MongoPrismaError('P2025', `Record to update not found (${model})`)
    return (await shape(db, model, [fromDoc(meta, doc)!], args))[0]
  }

  async function updateMany(args: { where?: Record<string, unknown>; data: Record<string, unknown> }) {
    const { db, c } = await col()
    try {
      const res = await c.updateMany(await buildFilter(db, model, args.where), buildUpdate(model, args.data))
      return { count: res.modifiedCount }
    } catch (err) {
      wrapWriteError(err, model)
    }
  }

  async function upsert(args: { where: Record<string, unknown>; create: Record<string, unknown>; update: Record<string, unknown>; select?: QueryArgs['select']; include?: QueryArgs['include'] }) {
    const { db, c } = await col()
    const filter = await buildFilter(db, model, args.where)
    const existing = await c.findOne(filter, { projection: { _id: 1 } })
    if (existing) return update({ where: args.where, data: args.update, select: args.select, include: args.include })
    try {
      return await create({ data: args.create, select: args.select, include: args.include })
    } catch (err) {
      // Lost a race with a concurrent insert: apply the update instead.
      if ((err as MongoPrismaError).code === 'P2002' && (await c.findOne(filter))) {
        return update({ where: args.where, data: args.update, select: args.select, include: args.include })
      }
      throw err
    }
  }

  async function cascade(db: Db, ids: unknown[]) {
    for (const rel of Object.values(meta.relations ?? {})) {
      if (!rel.cascadeOnDelete || rel.localField) continue
      const other = MODELS[rel.model]
      await db.collection(other.collection).deleteMany({ [dbField(other, rel.foreignField!)]: { $in: ids } })
    }
  }

  async function del(args: { where: Record<string, unknown>; select?: QueryArgs['select']; include?: QueryArgs['include'] }) {
    const { db, c } = await col()
    const filter = await buildFilter(db, model, args.where)
    const doc = await c.findOne(filter)
    if (!doc) throw new MongoPrismaError('P2025', `Record to delete does not exist (${model})`)
    const shaped = (await shape(db, model, [fromDoc(meta, doc)!], args))[0]
    await cascade(db, [doc._id])
    await c.deleteOne({ _id: doc._id })
    return shaped
  }

  async function deleteMany(args: { where?: Record<string, unknown> } = {}) {
    const { db, c } = await col()
    const filter = await buildFilter(db, model, args.where)
    if (meta.relations && Object.values(meta.relations).some((r) => r.cascadeOnDelete)) {
      const ids = (await c.find(filter, { projection: { _id: 1 } }).toArray()).map((d) => d._id)
      await cascade(db, ids)
      const res = await c.deleteMany({ _id: { $in: ids } })
      return { count: res.deletedCount }
    }
    const res = await c.deleteMany(filter)
    return { count: res.deletedCount }
  }

  async function count(args: { where?: Record<string, unknown> } = {}) {
    const { db, c } = await col()
    return c.countDocuments(await buildFilter(db, model, args.where))
  }

  type AggSpec = Record<string, boolean>
  type AggArgs = { where?: Record<string, unknown>; _count?: AggSpec | true; _sum?: AggSpec; _avg?: AggSpec; _min?: AggSpec; _max?: AggSpec }

  function aggStages(args: AggArgs) {
    const group: Document = {}
    const ops: [keyof AggArgs, string][] = [['_sum', '$sum'], ['_avg', '$avg'], ['_min', '$min'], ['_max', '$max']]
    for (const [key, op] of ops) {
      const spec = args[key] as AggSpec | undefined
      for (const [f, on] of Object.entries(spec ?? {})) if (on) group[`${key}__${f}`] = { [op]: `$${dbField(meta, f)}` }
    }
    if (args._count === true) group['_count___all'] = { $sum: 1 }
    else for (const [f, on] of Object.entries(args._count ?? {})) {
      if (!on) continue
      group[`_count__${f}`] = f === '_all'
        ? { $sum: 1 }
        : { $sum: { $cond: [{ $ne: [{ $ifNull: [`$${dbField(meta, f)}`, null] }, null] }, 1, 0] } }
    }
    return group
  }

  function unpackAgg(row: Document, args: AggArgs) {
    const out: Record<string, unknown> = {}
    for (const key of ['_sum', '_avg', '_min', '_max'] as const) {
      if (!args[key]) continue
      const o: Record<string, unknown> = {}
      for (const f of Object.keys(args[key]!)) o[f] = row[`${key}__${f}`] ?? null
      out[key] = o
    }
    if (args._count === true) out._count = row['_count___all'] ?? 0
    else if (args._count) {
      const o: Record<string, unknown> = {}
      for (const f of Object.keys(args._count)) o[f] = row[`_count__${f}`] ?? 0
      out._count = o
    }
    return out
  }

  async function aggregate(args: AggArgs) {
    const { db, c } = await col()
    const filter = await buildFilter(db, model, args.where)
    const [row] = await c.aggregate([{ $match: filter }, { $group: { _id: null, ...aggStages(args) } }]).toArray()
    // $sum over zero documents yields no row; Prisma returns nulls / 0.
    return unpackAgg(row ?? {}, args)
  }

  async function groupBy(args: AggArgs & { by: string[] | string; orderBy?: QueryArgs['orderBy']; skip?: number; take?: number }) {
    const { db, c } = await col()
    const by = Array.isArray(args.by) ? args.by : [args.by]
    const filter = await buildFilter(db, model, args.where)
    const id: Document = {}
    for (const f of by) id[f] = `$${dbField(meta, f)}`
    const pipeline: Document[] = [{ $match: filter }, { $group: { _id: id, ...aggStages(args) } }]
    const sort = toSort(meta, args.orderBy).filter(([f]) => by.some((b) => dbField(meta, b) === f))
    if (sort.length) pipeline.push({ $sort: Object.fromEntries(sort.map(([f, d]) => [`_id.${by.find((b) => dbField(meta, b) === f)}`, d])) })
    if (args.skip) pipeline.push({ $skip: args.skip })
    if (args.take !== undefined) pipeline.push({ $limit: args.take })
    const rows = await c.aggregate(pipeline).toArray()
    return rows.map((row) => {
      const out: Record<string, unknown> = {}
      for (const f of by) {
        const v = row._id?.[f]
        out[f] = v instanceof ObjectId ? v.toHexString() : v ?? null
      }
      return { ...out, ...unpackAgg(row, args) }
    })
  }

  return {
    findMany,
    findFirst,
    findFirstOrThrow: (args: QueryArgs = {}) => orThrow(findFirst(args)),
    findUnique: (args: QueryArgs) => findFirst(args),
    findUniqueOrThrow: (args: QueryArgs) => orThrow(findFirst(args)),
    create,
    update,
    updateMany,
    upsert,
    delete: del,
    deleteMany,
    count,
    aggregate,
    groupBy,
  }
}

export function createMongoPrisma() {
  const client: Record<string, unknown> = {}
  for (const model of Object.keys(MODELS)) client[model] = createDelegate(model)
  client.$connect = async () => { await getDb() }
  client.$disconnect = async () => {
    if (sharedClient) {
      const c = await sharedClient.catch(() => null)
      sharedClient = null
      await c?.close()
    }
  }
  return client
}

/** Exposed for tests. */
export const __internal = { MODELS, buildFilter, buildUpdate, buildInsertDoc, fromDoc }
