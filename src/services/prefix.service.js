'use strict'

const config = require('../config')
const { customAlphabet } = require('nanoid')

const nanoid = customAlphabet('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789', 8)

const ALLOWED_PREFIXES = new Set(Object.values(config.prefixes))

// Prefix → gateway mapping (mirrors both projects):
//   BILL → faspay        (survey: bill_no = 'BILL-...' stored in Transaction.bill_no)
//   RC   → singapay      (survey: reff_no = 'RC' + strtoupper(uniqid()))
//   INV  → singapay      (GrapadiStrategix: reff_no = 'INV-YYYYMMDD-...')
//   DSB  → singapay      (disbursement reference_number)
const PREFIX_GATEWAY_MAP = {
  [config.prefixes.BILL]: 'faspay',
  [config.prefixes.RC]:   'singapay',
  [config.prefixes.INV]:  'singapay',
  [config.prefixes.DSB]:  'singapay',
}

/**
 * Generate a normalised payment ID.
 * Format: {PREFIX}-{YYYYMMDD}-{RANDOM8}
 * Example: BILL-20240427-A1B2C3D4 | INV-20240427-X9Y8Z7W6
 *
 * Note: legacy survey SingaPay IDs use the shape RC{UNIQID} (no dashes).
 * Use generateLegacyRcId() for that format.
 *
 * @param {string} prefix - One of BILL | RC | INV | DSB
 * @returns {string}
 */
function generatePaymentId(prefix) {
  if (!ALLOWED_PREFIXES.has(prefix)) {
    throw new Error(
      `Unknown payment prefix: ${prefix}. Allowed: ${[...ALLOWED_PREFIXES].join(', ')}`
    )
  }

  const today = new Date()
  const datePart = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0'),
  ].join('')

  return `${prefix}-${datePart}-${nanoid()}`
}

/**
 * Generate a legacy-style SingaPay reff_no as used in the survey project.
 * Format: RC{UPPERCASE_UNIQID}  e.g. RC65F3A1B2C3D4
 *
 * @returns {string}
 */
function generateLegacyRcId() {
  return `RC${nanoid()}`
}

/**
 * Parse a payment ID string into its components.
 * Accepts both the standard format (PREFIX-YYYYMMDD-UNIQUEID)
 * and the legacy RC format (RC{ALPHANUM}).
 *
 * @param {string} paymentId
 * @returns {{ prefix: string|null, date: string|null, uniqueId: string|null, isValid: boolean, isLegacy: boolean }}
 */
function parsePaymentId(paymentId) {
  if (!paymentId || typeof paymentId !== 'string') {
    return { prefix: null, date: null, uniqueId: null, isValid: false, isLegacy: false }
  }

  const trimmed = paymentId.trim()

  // Legacy RC format: starts with RC followed by alphanumeric chars, no dashes
  if (/^RC[A-Z0-9]+$/i.test(trimmed) && !trimmed.includes('-')) {
    return {
      prefix: 'RC',
      date: null,
      uniqueId: trimmed.substring(2),
      isValid: true,
      isLegacy: true,
    }
  }

  const parts = trimmed.split('-')

  if (parts.length !== 3) {
    return { prefix: null, date: null, uniqueId: null, isValid: false, isLegacy: false }
  }

  const [prefix, date, uniqueId] = parts

  const isValidPrefix = ALLOWED_PREFIXES.has(prefix)
  const isValidDate = /^\d{8}$/.test(date)
  const isValidUniqueId = /^[A-Z0-9]{8}$/i.test(uniqueId)

  return {
    prefix,
    date,
    uniqueId,
    isValid: isValidPrefix && isValidDate && isValidUniqueId,
    isLegacy: false,
  }
}

/**
 * Validate whether a given payment ID is recognised.
 *
 * @param {string} paymentId
 * @returns {boolean}
 */
function validatePaymentId(paymentId) {
  return parsePaymentId(paymentId).isValid
}

/**
 * Detect the gateway based on payment ID prefix.
 *
 * @param {string} paymentId
 * @returns {string|null}
 */
function detectGatewayByPrefix(paymentId) {
  const { prefix, isValid } = parsePaymentId(paymentId)
  if (!isValid) return null
  return PREFIX_GATEWAY_MAP[prefix] || null
}

/**
 * List all registered prefixes and their gateway mappings.
 *
 * @returns {Array<{ key: string, prefix: string, gateway: string }>}
 */
function listPrefixes() {
  return Object.entries(config.prefixes).map(([key, prefix]) => ({
    key,
    prefix,
    gateway: PREFIX_GATEWAY_MAP[prefix] || 'unknown',
  }))
}

module.exports = {
  generatePaymentId,
  generateLegacyRcId,
  parsePaymentId,
  validatePaymentId,
  detectGatewayByPrefix,
  listPrefixes,
  ALLOWED_PREFIXES,
  PREFIX_GATEWAY_MAP,
}
