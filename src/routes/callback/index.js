'use strict'

const faspayCallbackRoute        = require('./midtrans')   // Faspay handler
const singapayCallbackRoute      = require('./xendit')     // SingaPay payment handler
const singapayDisbursementRoute  = require('./duitku')     // SingaPay disbursement handler
const genericCallbackRoute       = require('./generic')

async function callbackRoutes(fastify) {
  fastify.register(faspayCallbackRoute,       { prefix: '/callback' })
  fastify.register(singapayCallbackRoute,     { prefix: '/callback' })
  fastify.register(singapayDisbursementRoute, { prefix: '/callback' })
  fastify.register(genericCallbackRoute,      { prefix: '/callback' })
}

module.exports = callbackRoutes
