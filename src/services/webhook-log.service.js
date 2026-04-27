'use strict'

const fs     = require('fs')
const path   = require('path')
const config = require('../config')

// When LOG_DRIVER=console (e.g. Vercel serverless), skip all file I/O
// and write structured JSON to stdout instead.
const USE_CONSOLE = process.env.LOG_DRIVER === 'console'

const LOG_DIR = path.resolve(process.cwd(), config.log.dir)

if (!USE_CONSOLE) {
  try {
    if (!fs.existsSync(LOG_DIR)) {
      fs.mkdirSync(LOG_DIR, { recursive: true })
    }
  } catch {
    // filesystem is read-only (serverless env) — fall back to console silently
  }
}

/**
 * Returns today's log file path.
 * Format: logs/webhook-YYYY-MM-DD.log
 */
function getTodayLogPath() {
  const today = new Date().toISOString().slice(0, 10) // YYYY-MM-DD
  return path.join(LOG_DIR, `webhook-${today}.log`)
}

/**
 * Append a structured JSON log entry to today's log file.
 *
 * @param {Object} entry
 */
function appendLog(entry) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    ...entry,
  })

  if (USE_CONSOLE) {
    console.log('[webhook-log]', line)
    return
  }

  try {
    fs.appendFileSync(getTodayLogPath(), line + '\n', 'utf8')
  } catch {
    console.log('[webhook-log]', line)
  }
}

/**
 * Write a webhook received log entry.
 *
 * @param {string} gateway   - faspay | singapay | singapay-disbursement | generic
 * @param {string} paymentId - bill_no / reff_no / reference_number
 * @param {string} status    - normalized status
 * @param {number|null} amount
 * @param {string} ip
 * @param {boolean} signatureValid
 * @param {Object} [meta]    - any extra fields
 */
function logWebhookReceived({ gateway, paymentId, status, amount, ip, signatureValid, meta = {} }) {
  appendLog({
    event:         'webhook_received',
    gateway,
    paymentId:     paymentId || null,
    status:        status   || null,
    amount:        amount   ?? null,
    ip,
    signatureValid,
    ...meta,
  })
}

/**
 * Write a webhook error log entry.
 *
 * @param {string} gateway
 * @param {string} reason    - Short reason code (e.g. 'invalid_signature', 'invalid_prefix', 'exception')
 * @param {string} [message] - Human-readable message
 * @param {Object} [meta]
 */
function logWebhookError({ gateway, reason, message = '', meta = {} }) {
  appendLog({
    event:   'webhook_error',
    gateway,
    reason,
    message,
    ...meta,
  })
}

/**
 * List available log files sorted newest first.
 *
 * @returns {Array<{ file: string, date: string, sizeBytes: number }>}
 */
function listLogFiles() {
  if (USE_CONSOLE) return []
  const files = fs.readdirSync(LOG_DIR).filter(f => f.startsWith('webhook-') && f.endsWith('.log'))

  return files
    .map(f => {
      const stat = fs.statSync(path.join(LOG_DIR, f))
      const dateMatch = f.match(/webhook-(\d{4}-\d{2}-\d{2})\.log/)
      return {
        file:      f,
        date:      dateMatch ? dateMatch[1] : f,
        sizeBytes: stat.size,
      }
    })
    .sort((a, b) => b.date.localeCompare(a.date))
}

/**
 * Read and parse a specific log file, returning an array of log entries.
 * Supports optional filters.
 *
 * @param {string} filename  - e.g. 'webhook-2024-04-27.log'
 * @param {Object} [filters]
 * @param {string} [filters.gateway]
 * @param {string} [filters.event]
 * @param {string} [filters.paymentId]
 * @param {string} [filters.status]
 * @param {number} [filters.limit]
 * @returns {Array<Object>}
 */
function readLogFile(filename, filters = {}) {
  if (USE_CONSOLE) return []
  const filePath = path.join(LOG_DIR, path.basename(filename)) // prevent path traversal

  if (!fs.existsSync(filePath)) return []

  const raw = fs.readFileSync(filePath, 'utf8')
  let entries = raw
    .split('\n')
    .filter(Boolean)
    .map(line => {
      try { return JSON.parse(line) } catch { return null }
    })
    .filter(Boolean)

  if (filters.gateway)   entries = entries.filter(e => e.gateway   === filters.gateway)
  if (filters.event)     entries = entries.filter(e => e.event     === filters.event)
  if (filters.paymentId) entries = entries.filter(e => e.paymentId === filters.paymentId)
  if (filters.status)    entries = entries.filter(e => e.status    === filters.status)

  // Newest first
  entries.reverse()

  if (filters.limit) entries = entries.slice(0, filters.limit)

  return entries
}

/**
 * Delete log files older than config.log.retentionDays.
 * Call this periodically (e.g. via a cron job or on startup).
 */
function purgeOldLogs() {
  if (USE_CONSOLE) return []
  const cutoff = new Date()
  cutoff.setDate(cutoff.getDate() - config.log.retentionDays)

  const files = fs.readdirSync(LOG_DIR).filter(f => f.startsWith('webhook-') && f.endsWith('.log'))
  const purged = []

  files.forEach(f => {
    const dateMatch = f.match(/webhook-(\d{4}-\d{2}-\d{2})\.log/)
    if (!dateMatch) return

    const fileDate = new Date(dateMatch[1])
    if (fileDate < cutoff) {
      fs.unlinkSync(path.join(LOG_DIR, f))
      purged.push(f)
    }
  })

  return purged
}

/**
 * Aggregate basic stats from a log file.
 *
 * @param {string} filename
 * @returns {{ total: number, byGateway: Object, byStatus: Object, byEvent: Object, errors: number }}
 */
function getLogStats(filename) {
  const entries = readLogFile(filename)

  const stats = {
    total:     entries.length,
    byGateway: {},
    byStatus:  {},
    byEvent:   {},
    errors:    0,
  }

  entries.forEach(e => {
    if (e.gateway) stats.byGateway[e.gateway] = (stats.byGateway[e.gateway] || 0) + 1
    if (e.status)  stats.byStatus[e.status]   = (stats.byStatus[e.status]   || 0) + 1
    if (e.event)   stats.byEvent[e.event]     = (stats.byEvent[e.event]     || 0) + 1
    if (e.event === 'webhook_error') stats.errors++
  })

  return stats
}

module.exports = {
  logWebhookReceived,
  logWebhookError,
  listLogFiles,
  readLogFile,
  purgeOldLogs,
  getLogStats,
  LOG_DIR,
}
