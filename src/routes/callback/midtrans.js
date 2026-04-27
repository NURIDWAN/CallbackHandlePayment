'use strict'

const {
  verifyFaspaySignature,
  normalizeFaspayCallback,
  buildFaspayResponse,
} = require('../../services/payment.service')
const { parsePaymentId } = require('../../services/prefix.service')
const { logWebhookReceived, logWebhookError } = require('../../services/webhook-log.service')
const config = require('../../config')

/**
 * Faspay payment notification webhook.
 * Matches FaspayController::notification() in the survey project.
 *
 * Faspay will retry this endpoint 3 times if it does not receive the
 * exact response_code '00' envelope, so we always respond with 200
 * and the Faspay-specific JSON envelope.
 */
async function faspayCallbackRoute(fastify) {
  fastify.post(
    '/faspay',
    {
      schema: {
        tags: ['Callback'],
        summary: 'Handle Faspay payment notification (survey project)',
        description:
          'Verifies sha1(md5(userId+password+bill_no+payment_status_code)) signature. ' +
          'Always returns the Faspay response envelope with response_code.',
        body: {
          type: 'object',
          required: ['bill_no', 'payment_status_code'],
          properties: {
            trx_id:              { type: 'string' },
            bill_no:             { type: 'string', description: 'Payment ID, e.g. BILL-20240427-A1B2C3D4' },
            merchant_id:         { type: 'string' },
            payment_status_code: { type: 'string', description: '0=unpaid 1=processing 2=paid 3=failed 7=expired 8=cancelled' },
            payment_status_desc: { type: 'string' },
            payment_channel:     { type: 'string' },
            payment_date:        { type: 'string' },
            payment_total:       { type: 'string' },
            signature:           { type: 'string' },
            bank_user_name:      { type: 'string' },
          },
          additionalProperties: true,
        },
        response: {
          200: {
            type: 'object',
            additionalProperties: true,
            properties: {
              response:      { type: 'string' },
              trx_id:        { type: 'string' },
              merchant_id:   { type: 'string' },
              bill_no:       { type: 'string' },
              response_code: { type: 'string' },
              response_desc: { type: 'string' },
              response_date: { type: 'string' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      // Accept both JSON and form-encoded bodies (Faspay can send either)
      const payload = request.body

      if (config.log.logWebhookPayload) {
        request.log.info({ gateway: 'faspay', payload }, 'Received Faspay notification')
      }

      const billNo = payload.bill_no || null
      const trxId  = payload.trx_id  || null

      // Verify signature
      if (!verifyFaspaySignature(payload)) {
        request.log.warn({ bill_no: billNo }, 'Faspay signature verification failed')
        logWebhookError({ gateway: 'faspay', reason: 'invalid_signature', message: 'sha1(md5) mismatch', meta: { bill_no: billNo, ip: request.ip } })
        return reply.code(200).send(
          buildFaspayResponse(billNo, trxId, '99', 'Signature validation failed')
        )
      }

      // Validate payment ID prefix
      const parsed = parsePaymentId(billNo)
      if (!parsed.isValid) {
        request.log.warn({ bill_no: billNo }, 'Faspay bill_no has invalid prefix format')
        logWebhookError({ gateway: 'faspay', reason: 'invalid_prefix', message: `Unknown bill_no format: ${billNo}`, meta: { bill_no: billNo, ip: request.ip } })
        return reply.code(200).send(
          buildFaspayResponse(billNo, trxId, '05', `Unknown bill_no format: ${billNo}`)
        )
      }

      const normalized = normalizeFaspayCallback(payload)

      request.log.info(
        {
          paymentId: normalized.paymentId,
          prefix:    parsed.prefix,
          status:    normalized.status,
          amount:    normalized.amount,
          gateway:   normalized.gateway,
        },
        'Faspay payment processed'
      )

      logWebhookReceived({
        gateway:       'faspay',
        paymentId:     normalized.paymentId,
        status:        normalized.status,
        amount:        normalized.amount,
        ip:            request.ip,
        signatureValid: true,
        meta: {
          prefix:        parsed.prefix,
          trx_id:        trxId,
          payment_channel: payload.payment_channel || null,
          payment_status_code: payload.payment_status_code,
        },
      })

      // TODO: Persist to database, emit event, notify internal service, etc.

      return reply.code(200).send(
        buildFaspayResponse(billNo, trxId, '00', 'Success')
      )
    }
  )

  /**
   * Faspay return URL — customer lands here after completing payment in browser.
   * Matches FaspayController::returnUrl().
   * Do NOT update payment status here; only the webhook above does that.
   */
  fastify.get(
    '/faspay/return',
    {
      schema: {
        tags: ['Callback'],
        summary: 'Faspay return URL (customer redirect after payment)',
        querystring: {
          type: 'object',
          properties: {
            bill_no: { type: 'string' },
            status:  { type: 'string' },
            trx_id:  { type: 'string' },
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
      const { bill_no: billNo, status, trx_id: trxId } = request.query

      request.log.info({ bill_no: billNo, status, trx_id: trxId }, 'Faspay return URL accessed')

      const parsed = parsePaymentId(billNo)

      return reply.code(200).send({
        success: true,
        message: 'Payment is being processed. Status will be updated via webhook.',
        data: {
          bill_no:  billNo,
          trx_id:   trxId  || null,
          status:   status  || null,
          is_valid_prefix: parsed.isValid,
          prefix:   parsed.prefix,
        },
      })
    }
  )
}

module.exports = faspayCallbackRoute
