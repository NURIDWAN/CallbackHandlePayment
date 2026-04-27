'use strict'

const {
  verifySingapayDisbursementSignature,
  normalizeSingapayDisbursementCallback,
} = require('../../services/payment.service')
const { parsePaymentId } = require('../../services/prefix.service')
const { logWebhookReceived, logWebhookError } = require('../../services/webhook-log.service')
const config = require('../../config')

/**
 * SingaPay disbursement (payout) webhook handler.
 *
 * Matches:
 *   - survey:           SingaPayWebhookController::handleDisbursement()
 *                       → verifies X-PARTNER-ID == SINGAPAY_API_KEY (production only)
 *   - GrapadiStrategix: WebhookService::processDisbursementWebhook()
 *                       → uses data.reference_number to look up AffiliateWithdrawal
 *
 * Payment ID: data.reference_number should carry a DSB-prefixed ID
 *             (or legacy Singapay reference string).
 */
async function singapayDisbursementRoute(fastify) {
  fastify.post(
    '/singapay/disbursement',
    {
      schema: {
        tags: ['Callback'],
        summary: 'Handle SingaPay disbursement (payout) webhook',
        description:
          'survey: verifies X-PARTNER-ID header in production. ' +
          'GrapadiStrategix: looks up withdrawal by data.reference_number.',
        headers: {
          type: 'object',
          properties: {
            'x-partner-id': { type: 'string', description: 'Required in production (equals SINGAPAY_API_KEY)' },
          },
        },
        body: {
          type: 'object',
          properties: {
            status:  { type: ['number', 'string'] },
            success: { type: ['boolean', 'string', 'number'] },
            data: {
              type: 'object',
              properties: {
                transaction_id:     { type: 'string' },
                reference_number:   { type: 'string', description: 'Disbursement reference, e.g. DSB-20240427-XXXXXXXX' },
                status:             { type: 'string', description: 'success | failed | pending' },
                bank_code:          { type: 'string' },
                bank_account_number:{ type: 'string' },
                bank_account_name:  { type: 'string' },
                post_timestamp:     { type: ['string', 'number'] },
                processed_timestamp:{ type: ['string', 'number'] },
                notes:              { type: 'string' },
                amount_value:       { type: ['string', 'number'] },
                amount_currency:    { type: 'string' },
              },
              additionalProperties: true,
            },
          },
          additionalProperties: true,
        },
        response: {
          200: {
            type: 'object',
            properties: {
              status:  { type: 'number' },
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
      const partnerId = request.headers['x-partner-id'] || ''

      if (config.log.logWebhookPayload) {
        request.log.info({ gateway: 'singapay-disbursement', payload }, 'Received SingaPay disbursement webhook')
      }

      // Verify partner ID (production only — matches survey SingaPayWebhookController)
      if (!verifySingapayDisbursementSignature(partnerId)) {
        request.log.warn({ partnerId }, 'SingaPay disbursement: invalid X-PARTNER-ID')
        logWebhookError({ gateway: 'singapay-disbursement', reason: 'invalid_partner_id', message: 'X-PARTNER-ID mismatch', meta: { ip: request.ip } })
        return reply.code(401).send({
          status:  401,
          success: false,
          message: 'Invalid Partner ID',
          data:    null,
        })
      }

      const normalized = normalizeSingapayDisbursementCallback(payload)
      const referenceId = normalized.referenceId

      // Validate DSB prefix if present (optional — legacy disbursements may not carry a structured ID)
      if (referenceId) {
        const parsed = parsePaymentId(referenceId)
        if (parsed.isValid) {
          request.log.info(
            {
              referenceId,
              prefix:    parsed.prefix,
              isLegacy:  parsed.isLegacy,
              status:    normalized.status,
              amount:    normalized.amount,
              currency:  normalized.currency,
              bankCode:  normalized.bankCode,
              gateway:   normalized.gateway,
            },
            'SingaPay disbursement processed'
          )
        } else {
          request.log.info(
            { referenceId, status: normalized.status },
            'SingaPay disbursement processed (non-prefixed reference)'
          )
        }
      }

      logWebhookReceived({
        gateway:        'singapay-disbursement',
        paymentId:      normalized.referenceId,
        status:         normalized.status,
        amount:         normalized.amount,
        ip:             request.ip,
        signatureValid: true,
        meta: {
          transactionId: normalized.transactionId,
          bankCode:      normalized.bankCode,
          accountNumber: normalized.accountNumber,
          currency:      normalized.currency,
        },
      })

      // TODO: Update AffiliateWithdrawal status, update Disbursement model, etc.

      return reply.code(200).send({
        status:  200,
        success: true,
        message: 'Disbursement webhook received',
        data: {
          referenceId:   normalized.referenceId,
          transactionId: normalized.transactionId,
          status:        normalized.status,
          amount:        normalized.amount,
          currency:      normalized.currency,
          bankCode:      normalized.bankCode,
          accountNumber: normalized.accountNumber,
        },
      })
    }
  )
}

module.exports = singapayDisbursementRoute
