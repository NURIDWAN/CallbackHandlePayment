'use strict'

const {
  parsePaymentId,
  detectGatewayByPrefix,
} = require('../../services/prefix.service')
const config = require('../../config')

/**
 * Generic callback route — handles callbacks where gateway is determined
 * automatically by the payment ID prefix in the payload.
 */
async function genericCallbackRoute(fastify) {
  fastify.post(
    '/generic',
    {
      schema: {
        tags: ['Callback'],
        summary: 'Generic callback handler — gateway resolved from payment ID prefix',
        body: {
          type: 'object',
          required: ['payment_id'],
          properties: {
            payment_id: {
              type: 'string',
              description: 'Payment ID with prefix, e.g. ORD-20240427-AB123456',
            },
            status: { type: 'string' },
            amount: { type: 'number' },
          },
          additionalProperties: true,
        },
        response: {
          200: {
            type: 'object',
            properties: {
              success: { type: 'boolean' },
              message: { type: 'string' },
              data: { type: 'object', additionalProperties: true },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const payload = request.body

      if (config.log.logWebhookPayload) {
        request.log.info({ gateway: 'generic', payload }, 'Received generic callback')
      }

      const { payment_id } = payload
      const parsed = parsePaymentId(payment_id)

      if (!parsed.isValid) {
        return reply.code(422).send({
          success: false,
          message: `Invalid payment ID: ${payment_id}. Expected format: PREFIX-YYYYMMDD-UNIQUEID`,
          data: null,
        })
      }

      const gateway = detectGatewayByPrefix(payment_id)

      request.log.info(
        {
          paymentId: payment_id,
          prefix: parsed.prefix,
          resolvedGateway: gateway,
          status: payload.status,
          amount: payload.amount,
        },
        'Generic callback processed'
      )

      return reply.code(200).send({
        success: true,
        message: 'Callback received',
        data: {
          paymentId: payment_id,
          prefix: parsed.prefix,
          date: parsed.date,
          uniqueId: parsed.uniqueId,
          resolvedGateway: gateway,
          status: payload.status,
          amount: payload.amount,
          raw: payload,
        },
      })
    }
  )

  fastify.post(
    '/generate-id',
    {
      schema: {
        tags: ['Prefix'],
        summary: 'Generate a new payment ID with given prefix',
        description:
          'Supported prefixes: BILL (Faspay), RC (SingaPay survey legacy), INV (SingaPay GrapadiStrategix), DSB (SingaPay disbursement). ' +
          'Use legacy=true with prefix=RC to get the RC+UNIQID format used in the survey project.',
        body: {
          type: 'object',
          required: ['prefix'],
          properties: {
            prefix: {
              type: 'string',
              description: 'One of BILL | RC | INV | DSB',
            },
            legacy: {
              type: 'boolean',
              description: 'If true and prefix=RC, returns legacy RC{UNIQID} format (survey style)',
            },
          },
        },
        response: {
          200: {
            type: 'object',
            additionalProperties: true,
            properties: {
              paymentId: { type: 'string' },
              prefix:    { type: 'string' },
              gateway:   { type: 'string' },
              isLegacy:  { type: 'boolean' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const {
        generatePaymentId,
        generateLegacyRcId,
        detectGatewayByPrefix,
      } = require('../../services/prefix.service')
      const { prefix, legacy } = request.body

      try {
        let paymentId
        let isLegacy = false

        if (prefix === 'RC' && legacy === true) {
          paymentId = generateLegacyRcId()
          isLegacy  = true
        } else {
          paymentId = generatePaymentId(prefix)
        }

        const gateway = detectGatewayByPrefix(paymentId)

        return reply.code(200).send({
          paymentId,
          prefix,
          gateway,
          isLegacy,
        })
      } catch (err) {
        return reply.code(400).send({
          success: false,
          message: err.message,
          data: null,
        })
      }
    }
  )
}

module.exports = genericCallbackRoute
