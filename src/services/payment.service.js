'use strict'

const crypto = require('crypto')
const config = require('../config')

// ---------------------------------------------------------------------------
// FASPAY
// Used in: survey project (FaspayService.php, FaspayController.php)
// ---------------------------------------------------------------------------

/**
 * Generate Faspay signature.
 * Formula: sha1(md5(userId + password + billNo + paymentStatusCode))
 * Matches FaspayService::generateSignature()
 *
 * @param {string} billNo
 * @param {string} paymentStatusCode
 * @returns {string}
 */
function generateFaspaySignature(billNo, paymentStatusCode) {
  const inner = crypto
    .createHash('md5')
    .update(`${config.faspay.userId}${config.faspay.password}${billNo}${paymentStatusCode}`)
    .digest('hex')

  return crypto.createHash('sha1').update(inner).digest('hex')
}

/**
 * Verify Faspay notification signature.
 * Matches FaspayService::validateNotificationSignature()
 *
 * @param {Object} payload - Faspay notification payload
 * @returns {boolean}
 */
function verifyFaspaySignature(payload) {
  const billNo = String(payload.bill_no || '')
  const paymentStatusCode = String(payload.payment_status_code || '')
  const receivedSignature = String(payload.signature || '')

  if (!billNo || !paymentStatusCode || !receivedSignature) return false

  const expected = generateFaspaySignature(billNo, paymentStatusCode)

  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected.toLowerCase()),
      Buffer.from(receivedSignature.toLowerCase())
    )
  } catch {
    return false
  }
}

/**
 * Normalize Faspay notification to common format.
 * Matches status codes from FaspayService::handleNotification()
 *
 * @param {Object} payload
 * @returns {{ paymentId: string, status: string, amount: number, gateway: string, raw: Object }}
 */
function normalizeFaspayCallback(payload) {
  const statusMap = {
    '0': 'UNPAID',
    '1': 'PROCESSING',
    '2': 'PAID',
    '3': 'FAILED',
    '4': 'REVERSED',
    '5': 'BILL_NOT_FOUND',
    '7': 'EXPIRED',
    '8': 'CANCELLED',
    '9': 'UNKNOWN',
  }

  const statusCode = String(payload.payment_status_code ?? '9')

  return {
    paymentId: payload.bill_no,
    status: statusMap[statusCode] || 'UNKNOWN',
    amount: parseFloat(payload.payment_total || 0),
    gateway: 'faspay',
    gatewayTransactionId: payload.trx_id,
    paymentMethod: payload.payment_channel,
    paymentDate: payload.payment_date || null,
    raw: payload,
  }
}

/**
 * Build the standard Faspay response envelope.
 * Faspay requires this exact format or it will retry the webhook.
 *
 * @param {string} billNo
 * @param {string} trxId
 * @param {string} responseCode - '00' = success, '99' = error, '05' = not found
 * @param {string} responseDesc
 * @returns {Object}
 */
function buildFaspayResponse(billNo, trxId, responseCode, responseDesc) {
  return {
    response: 'Payment Notification',
    trx_id: trxId || null,
    merchant_id: config.faspay.merchantId,
    bill_no: billNo || null,
    response_code: responseCode,
    response_desc: responseDesc,
    response_date: new Date().toISOString().replace('T', ' ').substring(0, 19),
  }
}

// ---------------------------------------------------------------------------
// SINGAPAY
// Used in: survey (SingaPayService.php, SingaPayWebhookController.php)
//          GrapadiStrategix (WebhookService.php, SingapayApiService.php)
// ---------------------------------------------------------------------------

/**
 * Sort an object's keys recursively (matches WebhookService::sortArrayRecursive).
 *
 * @param {Object} obj
 * @returns {Object}
 */
function sortObjectRecursive(obj) {
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) return obj

  return Object.keys(obj)
    .sort()
    .reduce((acc, key) => {
      acc[key] = sortObjectRecursive(obj[key])
      return acc
    }, {})
}

/**
 * Verify SingaPay payment webhook signature.
 * Formula: HMAC-SHA256(sortedJsonBody, webhookSecret) compared to X-Signature header.
 * Matches GrapadiStrategix WebhookService::validateWebhookSignature()
 *
 * In mock mode (SINGAPAY_MODE=mock) validation is always skipped.
 * In production, optional IP whitelist is checked first.
 *
 * @param {Object} rawBody   - Parsed JSON body
 * @param {string} signature - Value of X-Signature header
 * @param {string} clientIp  - Caller IP (for whitelist check)
 * @returns {boolean}
 */
function verifySingapayWebhookSignature(rawBody, signature, clientIp) {
  if (config.singapay.mode === 'mock') return true

  // IP whitelist — optional, empty string disables the check
  const whitelist = config.singapay.ipWhitelist
  if (whitelist) {
    const allowed = whitelist.split(',').map((ip) => ip.trim())
    if (!allowed.includes(clientIp)) return false
  }

  const secret =
    config.singapay.webhookSecret ||
    config.singapay.clientSecret ||
    config.singapay.clientId

  if (!signature || !secret) return false

  try {
    const sorted = sortObjectRecursive(rawBody)
    const sortedBody = JSON.stringify(sorted)
    const expected = crypto.createHmac('sha256', secret).update(sortedBody).digest('hex')

    return crypto.timingSafeEqual(
      Buffer.from(expected),
      Buffer.from(signature)
    )
  } catch {
    return false
  }
}

/**
 * Verify SingaPay disbursement webhook (survey style).
 * Survey uses X-PARTNER-ID header == SINGAPAY_API_KEY in production.
 * Matches SingaPayWebhookController::handleDisbursement()
 *
 * @param {string} partnerId - Value of X-PARTNER-ID header
 * @returns {boolean}
 */
function verifySingapayDisbursementSignature(partnerId) {
  if (config.singapay.mode !== 'production') return true
  if (!partnerId || !config.singapay.apiKey) return false

  try {
    return crypto.timingSafeEqual(
      Buffer.from(config.singapay.apiKey),
      Buffer.from(partnerId)
    )
  } catch {
    return false
  }
}

/**
 * Normalize SingaPay payment webhook to common format.
 * Handles both survey payload shape and GrapadiStrategix shape.
 *
 * Survey:   data.payment.additional_info.payment_link.reff_no, data.transaction.status
 * GrapadiStrategix: data.transaction.reff_no, data.transaction.status
 *
 * @param {Object} payload
 * @returns {{ paymentId: string, status: string, amount: number|null, gateway: string, raw: Object }}
 */
function normalizeSingapayPaymentCallback(payload) {
  const statusMap = {
    paid: 'PAID',
    success: 'PAID',
    pending: 'PENDING',
    failed: 'FAILED',
    expired: 'EXPIRED',
  }

  // GrapadiStrategix shape
  const txData = payload?.data?.transaction || {}

  // Survey shape fallback
  const reffNo =
    txData.reff_no ||
    payload?.data?.payment?.additional_info?.payment_link?.reff_no ||
    null

  const rawStatus = String(txData.status || payload?.data?.transaction?.status || 'pending').toLowerCase()

  return {
    paymentId: reffNo,
    status: statusMap[rawStatus] || 'UNKNOWN',
    amount: txData.amount?.value
      ? parseFloat(txData.amount.value)
      : parseFloat(payload?.data?.transaction?.amount || 0) || null,
    gateway: 'singapay',
    paymentMethod: payload?.data?.payment?.method || payload?.data?.payment?.additional_info?.method || null,
    paidAt: txData.processed_timestamp || txData.post_timestamp || null,
    raw: payload,
  }
}

/**
 * Normalize SingaPay disbursement webhook to common format.
 * Matches SingaPayWebhookController and WebhookService::processDisbursementWebhook()
 *
 * @param {Object} payload
 * @returns {{ referenceId: string, transactionId: string, status: string, amount: number|null, gateway: string, raw: Object }}
 */
function normalizeSingapayDisbursementCallback(payload) {
  const data = payload?.data || {}

  const statusMap = {
    success: 'SUCCESS',
    failed: 'FAILED',
    pending: 'PENDING',
  }

  const rawStatus = String(data.status || 'pending').toLowerCase()

  return {
    referenceId: data.reference_number || null,
    transactionId: data.transaction_id || null,
    status: statusMap[rawStatus] || 'UNKNOWN',
    amount: data.amount_value ? parseFloat(data.amount_value) : null,
    currency: data.amount_currency || 'IDR',
    bankCode: data.bank_code || null,
    accountNumber: data.bank_account_number || null,
    gateway: 'singapay',
    raw: payload,
  }
}

module.exports = {
  // Faspay
  generateFaspaySignature,
  verifyFaspaySignature,
  normalizeFaspayCallback,
  buildFaspayResponse,
  // SingaPay
  sortObjectRecursive,
  verifySingapayWebhookSignature,
  verifySingapayDisbursementSignature,
  normalizeSingapayPaymentCallback,
  normalizeSingapayDisbursementCallback,
}
