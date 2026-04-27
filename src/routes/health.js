'use strict'

const config = require('../config')
const { listPrefixes } = require('../services/prefix.service')

async function healthRoutes(fastify) {
  fastify.get(
    '/health',
    {
      schema: {
        tags: ['Health'],
        summary: 'Health check endpoint',
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              service: { type: 'string' },
              environment: { type: 'string' },
              timestamp: { type: 'string' },
              uptime: { type: 'number' },
            },
          },
        },
      },
    },
    async (request, reply) => {
      return {
        status: 'ok',
        service: config.app.name,
        environment: config.env,
        timestamp: new Date().toISOString(),
        uptime: process.uptime(),
      }
    }
  )

  fastify.get(
    '/prefixes',
    {
      schema: {
        tags: ['Prefix'],
        summary: 'List all registered payment ID prefixes',
        response: {
          200: {
            type: 'object',
            properties: {
              prefixes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    key: { type: 'string' },
                    prefix: { type: 'string' },
                    gateway: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      return { prefixes: listPrefixes() }
    }
  )
}

module.exports = healthRoutes
