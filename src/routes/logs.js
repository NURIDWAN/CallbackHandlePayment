'use strict'

const config = require('../config')
const {
  listLogFiles,
  readLogFile,
  getLogStats,
  purgeOldLogs,
} = require('../services/webhook-log.service')

/**
 * Optional simple API-key guard for the log viewer.
 * Set LOG_VIEWER_SECRET in .env to enable.
 */
function checkSecret(request, reply) {
  const secret = config.log.viewerSecret
  if (!secret) return true // no auth required

  const provided = request.headers['x-log-secret'] || request.query.secret || ''
  if (provided !== secret) {
    reply.code(401).send({ success: false, message: 'Unauthorized' })
    return false
  }
  return true
}

async function logRoutes(fastify) {
  if (!config.log.viewerEnabled) return

  /**
   * GET /logs
   * List all available log files with metadata.
   */
  fastify.get(
    '/logs',
    {
      schema: {
        tags: ['Logs'],
        summary: 'List available webhook log files',
        querystring: {
          type: 'object',
          properties: {
            secret: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              files: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    file:      { type: 'string' },
                    date:      { type: 'string' },
                    sizeBytes: { type: 'number' },
                  },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      if (!checkSecret(request, reply)) return

      if (process.env.LOG_DRIVER === 'console') {
        return reply.send({
          success: true,
          files: [],
          note: 'File logging disabled (LOG_DRIVER=console). Check Vercel Functions log dashboard instead.',
        })
      }

      return { success: true, files: listLogFiles() }
    }
  )

  /**
   * GET /logs/:date
   * Read and filter log entries for a specific date (YYYY-MM-DD).
   *
   * Query params:
   *   gateway    - faspay | singapay | singapay-disbursement | generic
   *   event      - webhook_received | webhook_error
   *   paymentId  - filter by exact payment ID
   *   status     - PAID | FAILED | PENDING | ...
   *   limit      - max entries (default 200)
   *   stats      - if 'true', return aggregated stats instead of raw entries
   */
  fastify.get(
    '/logs/:date',
    {
      schema: {
        tags: ['Logs'],
        summary: 'Read webhook log entries for a specific date',
        params: {
          type: 'object',
          required: ['date'],
          properties: {
            date: { type: 'string', description: 'YYYY-MM-DD or exact filename webhook-YYYY-MM-DD.log' },
          },
        },
        querystring: {
          type: 'object',
          properties: {
            gateway:   { type: 'string' },
            event:     { type: 'string' },
            paymentId: { type: 'string' },
            status:    { type: 'string' },
            limit:     { type: 'string' },
            stats:     { type: 'string' },
            secret:    { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            additionalProperties: true,
          },
        },
      },
    },
    async (request, reply) => {
      if (!checkSecret(request, reply)) return

      const { date } = request.params
      const { gateway, event, paymentId, status, limit, stats, secret: _s } = request.query

      // Accept either 'YYYY-MM-DD' or 'webhook-YYYY-MM-DD.log'
      const filename = date.startsWith('webhook-') ? date : `webhook-${date}.log`

      if (stats === 'true') {
        return reply.send({
          success: true,
          filename,
          stats: getLogStats(filename),
        })
      }

      const filters = {
        gateway,
        event,
        paymentId,
        status,
        limit: limit ? parseInt(limit, 10) : 200,
      }

      const entries = readLogFile(filename, filters)

      return reply.send({
        success: true,
        filename,
        count:   entries.length,
        filters: Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined)),
        entries,
      })
    }
  )

  /**
   * GET /logs/today
   * Shortcut — read today's log file.
   */
  fastify.get(
    '/logs/today',
    {
      schema: {
        tags: ['Logs'],
        summary: "Shortcut: read today's webhook log",
        querystring: {
          type: 'object',
          properties: {
            gateway:   { type: 'string' },
            event:     { type: 'string' },
            paymentId: { type: 'string' },
            status:    { type: 'string' },
            limit:     { type: 'string' },
            stats:     { type: 'string' },
            secret:    { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            additionalProperties: true,
          },
        },
      },
    },
    async (request, reply) => {
      if (!checkSecret(request, reply)) return

      const today = new Date().toISOString().slice(0, 10)
      const filename = `webhook-${today}.log`
      const { gateway, event, paymentId, status, limit, stats } = request.query

      if (stats === 'true') {
        return reply.send({
          success: true,
          filename,
          stats: getLogStats(filename),
        })
      }

      const filters = {
        gateway,
        event,
        paymentId,
        status,
        limit: limit ? parseInt(limit, 10) : 200,
      }

      const entries = readLogFile(filename, filters)

      return reply.send({
        success: true,
        filename,
        count:   entries.length,
        filters: Object.fromEntries(Object.entries(filters).filter(([, v]) => v !== undefined)),
        entries,
      })
    }
  )

  /**
   * DELETE /logs/purge
   * Manually trigger purge of old log files past retention period.
   */
  fastify.delete(
    '/logs/purge',
    {
      schema: {
        tags: ['Logs'],
        summary: `Purge log files older than LOG_RETENTION_DAYS (${config.log.retentionDays} days)`,
        querystring: {
          type: 'object',
          properties: {
            secret: { type: 'string' },
          },
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success:       { type: 'boolean' },
              purgedCount:   { type: 'number' },
              purgedFiles:   { type: 'array', items: { type: 'string' } },
              retentionDays: { type: 'number' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      if (!checkSecret(request, reply)) return

      const purgedFiles = purgeOldLogs()

      request.log.info({ purgedFiles }, 'Manual log purge triggered')

      return reply.send({
        success:       true,
        purgedCount:   purgedFiles.length,
        purgedFiles,
        retentionDays: config.log.retentionDays,
      })
    }
  )
}

module.exports = logRoutes
