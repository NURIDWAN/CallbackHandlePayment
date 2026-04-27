'use strict'

/**
 * End-to-end test for payment-callback-service
 *
 * Generates real signatures using the same formula as the Laravel projects,
 * then fires HTTP requests and validates responses.
 *
 * Run: node test/e2e.js
 *      node test/e2e.js --verbose   (show full response bodies)
 */

require('dotenv').config()

const http    = require('http')
const crypto  = require('crypto')
const process = require('process')

const BASE_URL  = `http://localhost:${process.env.PORT || 3000}`
const VERBOSE   = process.argv.includes('--verbose')

// ─── Credentials (read from .env) ──────────────────────────────────────────
const FASPAY_USER_ID  = process.env.FASPAY_USER_ID  || 'testuser'
const FASPAY_PASSWORD = process.env.FASPAY_PASSWORD || 'testpass'
const SINGAPAY_WEBHOOK_SECRET = process.env.SINGAPAY_WEBHOOK_SECRET || ''
const SINGAPAY_API_KEY        = process.env.SINGAPAY_API_KEY        || ''
const SINGAPAY_MODE           = process.env.SINGAPAY_MODE           || 'sandbox'

// ─── Colour helpers ────────────────────────────────────────────────────────
const GREEN  = '\x1b[32m'
const RED    = '\x1b[31m'
const YELLOW = '\x1b[33m'
const CYAN   = '\x1b[36m'
const RESET  = '\x1b[0m'
const BOLD   = '\x1b[1m'

let passed = 0
let failed = 0

// ─── Signature helpers ─────────────────────────────────────────────────────

/** sha1(md5(userId + password + billNo + statusCode)) */
function makeFaspaySignature(billNo, statusCode) {
  const inner = crypto.createHash('md5')
    .update(`${FASPAY_USER_ID}${FASPAY_PASSWORD}${billNo}${statusCode}`)
    .digest('hex')
  return crypto.createHash('sha1').update(inner).digest('hex')
}

/** Sort object keys recursively, then HMAC-SHA256 */
function sortObjectRecursive(obj) {
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return obj
  return Object.keys(obj).sort().reduce((acc, k) => {
    acc[k] = sortObjectRecursive(obj[k])
    return acc
  }, {})
}

function makeSingapaySignature(body) {
  const secret = SINGAPAY_WEBHOOK_SECRET
  if (!secret) return ''
  const sorted = sortObjectRecursive(body)
  return crypto.createHmac('sha256', secret).update(JSON.stringify(sorted)).digest('hex')
}

// ─── HTTP helper ───────────────────────────────────────────────────────────

function request(method, path, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const data   = body ? JSON.stringify(body) : null
    const opts   = {
      hostname: 'localhost',
      port:     process.env.PORT || 3000,
      path,
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(data ? { 'Content-Length': Buffer.byteLength(data) } : {}),
        ...headers,
      },
    }

    const req = http.request(opts, (res) => {
      let raw = ''
      res.on('data', chunk => raw += chunk)
      res.on('end', () => {
        try { resolve({ status: res.statusCode, body: JSON.parse(raw) }) }
        catch { resolve({ status: res.statusCode, body: raw }) }
      })
    })

    req.on('error', reject)
    if (data) req.write(data)
    req.end()
  })
}

// ─── Assertion helpers ─────────────────────────────────────────────────────

function assert(label, condition, got) {
  if (condition) {
    console.log(`  ${GREEN}✓${RESET} ${label}`)
    passed++
  } else {
    console.log(`  ${RED}✗ FAIL${RESET} ${label}`)
    if (got !== undefined) console.log(`    ${RED}got:${RESET}`, JSON.stringify(got, null, 2))
    failed++
  }
}

function section(title) {
  console.log(`\n${BOLD}${CYAN}━━━ ${title} ━━━${RESET}`)
}

function verbose(label, data) {
  if (VERBOSE) console.log(`  ${YELLOW}[verbose] ${label}${RESET}`, JSON.stringify(data, null, 2))
}

// ─── Tests ─────────────────────────────────────────────────────────────────

async function testHealth() {
  section('Health & Prefix')

  const r = await request('GET', '/health')
  verbose('GET /health', r.body)
  assert('GET /health → 200', r.status === 200, r.status)
  assert('status = ok',       r.body.status === 'ok', r.body.status)

  const p = await request('GET', '/prefixes')
  verbose('GET /prefixes', p.body)
  assert('GET /prefixes → 200', p.status === 200, p.status)
  assert('contains BILL prefix', p.body.prefixes?.some(x => x.prefix === 'BILL'), p.body.prefixes)
  assert('contains INV prefix',  p.body.prefixes?.some(x => x.prefix === 'INV'),  p.body.prefixes)
  assert('contains RC prefix',   p.body.prefixes?.some(x => x.prefix === 'RC'),   p.body.prefixes)
  assert('contains DSB prefix',  p.body.prefixes?.some(x => x.prefix === 'DSB'),  p.body.prefixes)
}

async function testGenerateId() {
  section('Generate Payment ID')

  for (const prefix of ['BILL', 'INV', 'DSB']) {
    const r = await request('POST', '/callback/generate-id', { prefix })
    verbose(`generate ${prefix}`, r.body)
    assert(`${prefix} → 200`,                  r.status === 200, r.status)
    assert(`${prefix} starts with ${prefix}-`, r.body.paymentId?.startsWith(`${prefix}-`), r.body.paymentId)
    assert(`${prefix} gateway correct`,
      prefix === 'BILL' ? r.body.gateway === 'faspay' : r.body.gateway === 'singapay',
      r.body.gateway
    )
    assert(`${prefix} isLegacy = false`, r.body.isLegacy === false, r.body.isLegacy)
  }

  // Legacy RC
  const rc = await request('POST', '/callback/generate-id', { prefix: 'RC', legacy: true })
  verbose('generate RC legacy', rc.body)
  assert('RC legacy → 200',                rc.status === 200, rc.status)
  assert('RC legacy starts with RC',       rc.body.paymentId?.startsWith('RC'), rc.body.paymentId)
  assert('RC legacy no dash',              !rc.body.paymentId?.includes('-'), rc.body.paymentId)
  assert('RC legacy isLegacy = true',      rc.body.isLegacy === true, rc.body.isLegacy)
  assert('RC legacy gateway = singapay',   rc.body.gateway === 'singapay', rc.body.gateway)
}

async function testFaspay() {
  section('Faspay Webhook')

  const billNo    = 'BILL-20260427-TEST0001'
  const statusCode = '2' // paid

  // ── Valid signature ────────────────────────────────────────────────────
  const sig  = makeFaspaySignature(billNo, statusCode)
  const payload = {
    bill_no:             billNo,
    trx_id:              'FP-TRX-001',
    merchant_id:         'MID001',
    payment_status_code: statusCode,
    payment_status_desc: 'Paid',
    payment_channel:     'BCA VA',
    payment_date:        '2026-04-27 10:30:00',
    payment_total:       '150000',
    signature:           sig,
  }

  verbose('Faspay payload', payload)
  const r = await request('POST', '/callback/faspay', payload)
  verbose('Faspay response', r.body)
  assert('valid sig → 200',                  r.status === 200, r.status)
  assert('response_code = 00',               r.body.response_code === '00', r.body.response_code)
  assert('bill_no echoed back',              r.body.bill_no === billNo, r.body.bill_no)
  assert('trx_id echoed back',               r.body.trx_id === 'FP-TRX-001', r.body.trx_id)
  assert('response = Payment Notification',  r.body.response === 'Payment Notification', r.body.response)

  // ── Invalid signature ─────────────────────────────────────────────────
  const rBad = await request('POST', '/callback/faspay', { ...payload, signature: 'wrongsig' })
  verbose('Faspay bad sig response', rBad.body)
  assert('invalid sig → 200 (Faspay must always get 200)', rBad.status === 200, rBad.status)
  assert('invalid sig → response_code = 99',               rBad.body.response_code === '99', rBad.body.response_code)

  // ── Invalid prefix ────────────────────────────────────────────────────
  const badBill    = 'UNKNOWN-20260427-ZZZZZZZZ'
  const badSig     = makeFaspaySignature(badBill, statusCode)
  const rBadPrefix = await request('POST', '/callback/faspay', {
    ...payload, bill_no: badBill, signature: badSig,
  })
  verbose('Faspay bad prefix response', rBadPrefix.body)
  assert('bad prefix → response_code = 05', rBadPrefix.body.response_code === '05', rBadPrefix.body.response_code)

  // ── Faspay return URL ─────────────────────────────────────────────────
  const rReturn = await request('GET', `/callback/faspay/return?bill_no=${billNo}&status=2&trx_id=FP-TRX-001`)
  verbose('Faspay return URL', rReturn.body)
  assert('return URL → 200',           rReturn.status === 200, rReturn.status)
  assert('return URL success = true',  rReturn.body.success === true, rReturn.body.success)
  assert('return URL is_valid_prefix', rReturn.body.data?.is_valid_prefix === true, rReturn.body.data)
}

async function testSingapayPayment() {
  section('SingaPay Payment Webhook')

  const isMock = SINGAPAY_MODE === 'mock'

  // ── GrapadiStrategix payload shape ────────────────────────────────────
  const body1 = {
    status:  200,
    success: true,
    data: {
      transaction: {
        reff_no:             'INV-20260427-GRPD0001',
        status:              'paid',
        amount:              { value: '250000', currency: 'IDR' },
        processed_timestamp: '27 Apr 2026 10:30:00',
      },
      payment: {
        method: 'VA_BCA',
      },
    },
  }
  const sig1 = makeSingapaySignature(body1)
  verbose('SingaPay GrapadiStrategix payload', body1)

  const r1 = await request('POST', '/callback/singapay', body1, { 'x-signature': sig1 })
  verbose('SingaPay GrapadiStrategix response', r1.body)
  assert('GrapadiStrategix shape → 200',       r1.status === 200, r1.status)
  assert('success = true',                      r1.body.success === true, r1.body)
  assert('paymentId = INV-20260427-GRPD0001',   r1.body.data?.paymentId === 'INV-20260427-GRPD0001', r1.body.data?.paymentId)
  assert('status = PAID',                        r1.body.data?.status === 'PAID', r1.body.data?.status)
  assert('amount = 250000',                      r1.body.data?.amount === 250000, r1.body.data?.amount)
  assert('isLegacy = false',                     r1.body.data?.isLegacy === false, r1.body.data?.isLegacy)
  assert('paymentMethod = VA_BCA',               r1.body.data?.paymentMethod === 'VA_BCA', r1.body.data?.paymentMethod)

  // ── survey payload shape (legacy RC) ─────────────────────────────────
  const body2 = {
    status:  200,
    success: true,
    data: {
      transaction: { status: 'paid' },
      payment: {
        method: 'QRIS',
        additional_info: {
          payment_link: { reff_no: 'RCABC12345' },
        },
      },
    },
  }
  const sig2 = makeSingapaySignature(body2)
  verbose('SingaPay survey legacy payload', body2)

  const r2 = await request('POST', '/callback/singapay', body2, { 'x-signature': sig2 })
  verbose('SingaPay survey legacy response', r2.body)
  assert('survey legacy shape → 200',    r2.status === 200, r2.status)
  assert('paymentId = RCABC12345',       r2.body.data?.paymentId === 'RCABC12345', r2.body.data?.paymentId)
  assert('isLegacy = true',              r2.body.data?.isLegacy === true, r2.body.data?.isLegacy)
  assert('status = PAID',                r2.body.data?.status === 'PAID', r2.body.data?.status)

  // ── Failed transaction ────────────────────────────────────────────────
  const body3 = {
    status:  200,
    success: true,
    data: {
      transaction: {
        reff_no: 'INV-20260427-FAILED01',
        status:  'failed',
        amount:  { value: '100000', currency: 'IDR' },
      },
    },
  }
  const sig3 = makeSingapaySignature(body3)
  const r3   = await request('POST', '/callback/singapay', body3, { 'x-signature': sig3 })
  verbose('SingaPay failed txn', r3.body)
  assert('failed txn → 200',      r3.status === 200, r3.status)
  assert('status = FAILED',       r3.body.data?.status === 'FAILED', r3.body.data?.status)

  // ── Invalid signature (only meaningful in non-mock mode) ──────────────
  if (!isMock && SINGAPAY_WEBHOOK_SECRET) {
    const r4 = await request('POST', '/callback/singapay', body1, { 'x-signature': 'badsignature' })
    verbose('SingaPay bad sig', r4.body)
    assert('bad sig → 400',          r4.status === 400, r4.status)
    assert('bad sig success = false', r4.body.success === false, r4.body.success)
  } else {
    console.log(`  ${YELLOW}⚠ skipping sig rejection test (SINGAPAY_MODE=${SINGAPAY_MODE})${RESET}`)
  }

  // ── Missing reff_no ───────────────────────────────────────────────────
  const body5 = { status: 200, success: true, data: { transaction: { status: 'paid' } } }
  const sig5  = makeSingapaySignature(body5)
  const r5    = await request('POST', '/callback/singapay', body5, { 'x-signature': sig5 })
  verbose('SingaPay missing reff_no', r5.body)
  assert('missing reff_no → 422', r5.status === 422, r5.status)
}

async function testSingapayDisbursement() {
  section('SingaPay Disbursement Webhook')

  const isMock = SINGAPAY_MODE !== 'production'

  // ── Valid disbursement ────────────────────────────────────────────────
  const body = {
    status:  200,
    success: true,
    data: {
      reference_number:    'DSB-20260427-PAYOUT01',
      transaction_id:      'TXN-DISBURSE-001',
      status:              'success',
      bank_code:           'BCA',
      bank_account_number: '1234567890',
      bank_account_name:   'John Doe',
      amount_value:        '500000',
      amount_currency:     'IDR',
    },
  }

  const r = await request('POST', '/callback/singapay/disbursement', body, {
    'x-partner-id': SINGAPAY_API_KEY || 'mock-partner-id',
  })
  verbose('Disbursement valid', r.body)
  assert('valid → 200',                   r.status === 200, r.status)
  assert('success = true',                r.body.success === true, r.body.success)
  assert('referenceId correct',           r.body.data?.referenceId === 'DSB-20260427-PAYOUT01', r.body.data?.referenceId)
  assert('transactionId correct',         r.body.data?.transactionId === 'TXN-DISBURSE-001', r.body.data?.transactionId)
  assert('status = SUCCESS',              r.body.data?.status === 'SUCCESS', r.body.data?.status)
  assert('amount = 500000',               r.body.data?.amount === 500000, r.body.data?.amount)
  assert('bankCode = BCA',                r.body.data?.bankCode === 'BCA', r.body.data?.bankCode)

  // ── Failed disbursement ───────────────────────────────────────────────
  const bodyFailed = {
    status: 200, success: true,
    data: { reference_number: 'DSB-20260427-FAILED01', transaction_id: 'TXN-002', status: 'failed', amount_value: '200000', amount_currency: 'IDR' },
  }
  const rFailed = await request('POST', '/callback/singapay/disbursement', bodyFailed, {
    'x-partner-id': SINGAPAY_API_KEY || 'mock-partner-id',
  })
  verbose('Disbursement failed', rFailed.body)
  assert('failed disbursement status = FAILED', rFailed.body.data?.status === 'FAILED', rFailed.body.data?.status)

  // ── Invalid partner ID (production only) ─────────────────────────────
  if (!isMock && SINGAPAY_API_KEY) {
    const rBad = await request('POST', '/callback/singapay/disbursement', body, { 'x-partner-id': 'wrong-id' })
    verbose('Disbursement bad partner', rBad.body)
    assert('bad partner id → 401', rBad.status === 401, rBad.status)
  } else {
    console.log(`  ${YELLOW}⚠ skipping partner ID rejection test (SINGAPAY_MODE=${SINGAPAY_MODE})${RESET}`)
  }
}

async function testLogViewer() {
  section('Log Viewer')

  const rList = await request('GET', '/logs')
  verbose('GET /logs', rList.body)
  assert('GET /logs → 200',     rList.status === 200, rList.status)
  assert('files is array',       Array.isArray(rList.body.files), rList.body.files)

  const rToday = await request('GET', '/logs/today')
  verbose('GET /logs/today', rToday.body)
  assert('GET /logs/today → 200',  rToday.status === 200, rToday.status)
  assert('entries is array',        Array.isArray(rToday.body.entries), rToday.body.entries)
  assert('has log entries (>0)',    rToday.body.count > 0, rToday.body.count)

  const rStats = await request('GET', '/logs/today?stats=true')
  verbose('GET /logs/today?stats', rStats.body)
  assert('stats → 200',            rStats.status === 200, rStats.status)
  assert('stats.total > 0',        rStats.body.stats?.total > 0, rStats.body.stats)
  assert('stats.byGateway exists', typeof rStats.body.stats?.byGateway === 'object', rStats.body.stats)

  // Filter by gateway
  const rFilter = await request('GET', '/logs/today?gateway=faspay')
  verbose('GET /logs/today?gateway=faspay', rFilter.body)
  assert('gateway filter → 200',   rFilter.status === 200, rFilter.status)
  assert('all entries are faspay',
    rFilter.body.entries?.every(e => e.gateway === 'faspay'),
    rFilter.body.entries?.map(e => e.gateway)
  )
}

// ─── Runner ────────────────────────────────────────────────────────────────

async function run() {
  console.log(`\n${BOLD}payment-callback-service — End-to-End Tests${RESET}`)
  console.log(`Base URL    : ${BASE_URL}`)
  console.log(`SINGAPAY_MODE: ${SINGAPAY_MODE}`)
  console.log(`Faspay creds: user=${FASPAY_USER_ID || '(empty)'} pass=${FASPAY_PASSWORD ? '***' : '(empty)'}`)
  console.log(`Webhook secret: ${SINGAPAY_WEBHOOK_SECRET ? '***set***' : '(empty — sig always passes in mock)'}`)

  try {
    await testHealth()
    await testGenerateId()
    await testFaspay()
    await testSingapayPayment()
    await testSingapayDisbursement()
    await testLogViewer()
  } catch (err) {
    console.error(`\n${RED}Unhandled error:${RESET}`, err.message)
    process.exit(1)
  }

  console.log(`\n${BOLD}Results: ${GREEN}${passed} passed${RESET}${BOLD}, ${failed > 0 ? RED : GREEN}${failed} failed${RESET}`)

  if (failed > 0) process.exit(1)
}

run()
