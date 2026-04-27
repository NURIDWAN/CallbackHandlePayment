'use strict'

const {
  verifySingapayWebhookSignature,
  normalizeSingapayPaymentCallback,
} = require('../../services/payment.service')
const { parsePaymentId } = require('../../services/prefix.service')
const { logWebhookReceived, logWebhookError } = require('../../services/webhook-log.service')
const config = require('../../config')

/**
 * SingaPay payment webhook handler.
 *
 * Matches:
 *   - GrapadiStrategix: WebhookService::processPaymentWebhook()
 *   - survey:           SingaPayService::webhook()
 *
 * Signature verified via HMAC-SHA256 on sorted JSON body (X-Signature header).
 * Skipped entirely in SINGAPAY_MODE=mock.
 *
 * Both payload shapes are normalised:
 *   GrapadiStrategix: data.transaction.reff_no
 *   survey:           data.payment.additional_info.payment_link.reff_no
 */
async function singapayCallbackRoute(fastify) {
  fastify.post(
    '/singapay',
    {
      schema: {
        tags: ['Callback'],
        summary: 'Handle SingaPay payment webhook (VA / QRIS / Payment Link)',
        description:
          'Verifies HMAC-SHA256(sorted JSON body, webhook_secret) from X-Signature header. ' +
          'Handles both GrapadiStrategix (data.transaction.reff_no) and survey (data.payment.additional_info...) payload shapes.',
        headers: {
          type: 'object',
          properties: {
            'x-signature': { type: 'string', description: 'HMAC-SHA256 of sorted JSON body' },
          },
        },
        body: {
          type: 'object',
          required: ['status', 'success'],
          properties: {
            status:  { type: ['number', 'string'] },
            success: { type: ['boolean', 'string', 'number'] },
            data:    { type: 'object', additionalProperties: true },
          },
          additionalProperties: true,
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              message: { type: 'string' },
              data:    { type: 'object', additionalProperties: true },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const payload   = request.body
      const signature = request.headers['x-signature'] || ''
      const clientIp  = request.ip

      if (config.log.logWebhookPayload) {
        request.log.info({ gateway: 'singapay', payload }, 'Received SingaPay payment webhook')
      }

      // Signature verification
      if (!verifySingapayWebhookSignature(payload, signature, clientIp)) {
        request.log.warn({ clientIp }, 'SingaPay signature verification failed')
        logWebhookError({ gateway: 'singapay', reason: 'invalid_signature', message: 'HMAC-SHA256 mismatch', meta: { ip: clientIp } })
        return reply.code(400).send({
          success: false,
          message: 'Invalid signature',
          data: null,
        })
      }

      // Normalise and extract payment ID
      const normalized = normalizeSingapayPaymentCallback(payload)
      const reffNo     = normalized.paymentId

      if (!reffNo) {
        request.log.warn({ payload }, 'SingaPay webhook: reff_no not found in payload')
        logWebhookError({ gateway: 'singapay', reason: 'missing_reff_no', message: 'reff_no not found in payload', meta: { ip: clientIp } })
        return reply.code(422).send({
          success: false,
          message: 'reff_no not found in payload',
          data: null,
        })
      }

      // Validate prefix
      const parsed = parsePaymentId(reffNo)
      if (!parsed.isValid) {
        request.log.warn({ reff_no: reffNo }, 'SingaPay reff_no has unrecognised prefix format')
        logWebhookError({ gateway: 'singapay', reason: 'invalid_prefix', message: `Unrecognised: ${reffNo}`, meta: { reff_no: reffNo, ip: clientIp } })
        return reply.code(422).send({
          success: false,
          message: `Unrecognised payment ID format: ${reffNo}`,
          data: null,
        })
      }

      request.log.info(
        {
          paymentId:    normalized.paymentId,
          prefix:       parsed.prefix,
          isLegacy:     parsed.isLegacy,
          status:       normalized.status,
          amount:       normalized.amount,
          paymentMethod: normalized.paymentMethod,
          gateway:      normalized.gateway,
        },
        'SingaPay payment processed'
      )

      logWebhookReceived({
        gateway:        'singapay',
        paymentId:      normalized.paymentId,
        status:         normalized.status,
        amount:         normalized.amount,
        ip:             clientIp,
        signatureValid: true,
        meta: {
          prefix:        parsed.prefix,
          isLegacy:      parsed.isLegacy,
          paymentMethod: normalized.paymentMethod,
          paidAt:        normalized.paidAt,
        },
      })

      // TODO: Persist to database, activate purchase, grant credits, run affiliate commission, etc.

      return reply.code(200).send({
        success: true,
        message: 'Webhook received',
        data: {
          paymentId:    normalized.paymentId,
          prefix:       parsed.prefix,
          isLegacy:     parsed.isLegacy,
          status:       normalized.status,
          amount:       normalized.amount,
          paymentMethod: normalized.paymentMethod,
          paidAt:       normalized.paidAt,
        },
      })
    }
  )
}

module.exports = singapayCallbackRoute
