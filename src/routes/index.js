'use strict'

const healthRoutes   = require('./health')
const callbackRoutes = require('./callback')
const logRoutes      = require('./logs')

async function registerRoutes(fastify) {
  fastify.register(healthRoutes)
  fastify.register(callbackRoutes)
  fastify.register(logRoutes)
}

module.exports = registerRoutes
