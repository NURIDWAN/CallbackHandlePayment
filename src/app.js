'use strict'

require('dotenv').config()

const fastify = require('fastify')
const config = require('./config')
const registerRoutes = require('./routes')

async function buildApp() {
  const app = fastify({
    logger: {
      level: config.log.level,
      ...(config.env === 'development'
        ? {
            transport: {
              target: 'pino-pretty',
              options: {
                translateTime: 'HH:MM:ss Z',
                ignore: 'pid,hostname',
                colorize: true,
              },
            },
          }
        : {}),
    },
  })

  await app.register(require('@fastify/helmet'))

  await app.register(require('@fastify/cors'), {
    origin: true,
    methods: ['GET', 'POST'],
  })

  await app.register(require('@fastify/formbody'))

  await app.register(require('@fastify/rate-limit'), {
    max: 100,
    timeWindow: '1 minute',
  })

  await app.register(require('@fastify/swagger'), {
    openapi: {
      openapi: '3.0.0',
      info: {
        title: config.app.name,
        description: 'Payment gateway callback handler with payment ID prefix routing',
        version: '1.0.0',
      },
      tags: [
        { name: 'Health', description: 'Service health & status' },
        { name: 'Prefix', description: 'Payment ID prefix management' },
        { name: 'Callback', description: 'Payment gateway callback endpoints' },
      ],
    },
  })

  await app.register(require('@fastify/swagger-ui'), {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: false,
    },
  })

  await registerRoutes(app)

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send({
      success: false,
      message: `Route ${request.method} ${request.url} not found`,
      data: null,
    })
  })

  app.setErrorHandler((error, request, reply) => {
    request.log.error(error)
    const statusCode = error.statusCode || 500
    reply.code(statusCode).send({
      success: false,
      message: error.message || 'Internal server error',
      data: null,
    })
  })

  return app
}

async function start() {
  const app = await buildApp()

  try {
    await app.listen({ port: config.port, host: config.host })
    app.log.info(`Swagger docs available at http://${config.host}:${config.port}/docs`)
  } catch (err) {
    app.log.error(err)
    process.exit(1)
  }
}

start()
