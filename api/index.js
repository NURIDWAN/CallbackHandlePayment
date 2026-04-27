'use strict'

/**
 * Vercel serverless entry point.
 * Wraps the Fastify app so it can run as a Vercel Function.
 *
 * Vercel sets NODE_ENV=production automatically.
 * File logging is disabled in this environment (filesystem is read-only).
 * All logs go to stdout → visible in Vercel's Functions log dashboard.
 */

require('dotenv').config()

const fastify      = require('fastify')
const config       = require('../src/config')
const registerRoutes = require('../src/routes')

let _app  // cached instance across warm invocations

async function buildApp() {
  if (_app) return _app

  const app = fastify({
    logger: {
      level: config.log.level,
    },
  })

  await app.register(require('@fastify/helmet'))
  await app.register(require('@fastify/cors'), { origin: true, methods: ['GET', 'POST', 'DELETE'] })
  await app.register(require('@fastify/formbody'))
  await app.register(require('@fastify/rate-limit'), { max: 100, timeWindow: '1 minute' })
  await app.register(require('@fastify/swagger'), {
    openapi: {
      openapi: '3.0.0',
      info: { title: config.app.name, description: 'Payment gateway callback service', version: '1.0.0' },
      tags: [
        { name: 'Health',    description: 'Service health & status' },
        { name: 'Prefix',    description: 'Payment ID prefix management' },
        { name: 'Callback',  description: 'Payment gateway callback endpoints' },
        { name: 'Logs',      description: 'Webhook log viewer' },
      ],
    },
  })
  await app.register(require('@fastify/swagger-ui'), {
    routePrefix: '/docs',
    uiConfig: { docExpansion: 'list', deepLinking: false },
  })

  await registerRoutes(app)

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({ success: false, message: `Route ${request.method} ${request.url} not found`, data: null })
  })

  app.setErrorHandler((error, request, reply) => {
    request.log.error(error)
    reply.code(error.statusCode || 500).send({
      success: false,
      message: error.message || 'Internal server error',
      data: null,
    })
  })

  await app.ready()
  _app = app
  return app
}

module.exports = async (req, res) => {
  const app = await buildApp()
  app.server.emit('request', req, res)
}
