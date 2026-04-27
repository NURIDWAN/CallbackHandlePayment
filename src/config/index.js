'use strict'

require('dotenv').config()

const config = {
  env: process.env.NODE_ENV || 'development',
  port: parseInt(process.env.PORT, 10) || 3000,
  host: process.env.HOST || '0.0.0.0',

  app: {
    name: process.env.APP_NAME || 'payment-callback-service',
    secret: process.env.APP_SECRET || 'default-secret-change-me',
  },

  log: {
    level: process.env.LOG_LEVEL || 'info',
    logWebhookPayload: process.env.LOG_WEBHOOK_PAYLOAD === 'true',
    // File logging
    dir: process.env.LOG_DIR || 'logs',
    retentionDays: parseInt(process.env.LOG_RETENTION_DAYS, 10) || 30,
    // Log viewer UI
    viewerEnabled: process.env.LOG_VIEWER_ENABLED !== 'false',
    viewerSecret: process.env.LOG_VIEWER_SECRET || '',  // empty = no auth required
  },

  // Faspay — used in survey project
  // Signature: sha1(md5(userId + password + billNo + paymentStatusCode))
  faspay: {
    merchantId: process.env.FASPAY_MERCHANT_ID || '',
    userId: process.env.FASPAY_USER_ID || '',
    password: process.env.FASPAY_PASSWORD || '',
    environment: process.env.FASPAY_ENVIRONMENT || 'sandbox',
  },

  // SingaPay — used in both survey & GrapadiStrategix
  // Webhook signature: HMAC-SHA256 over sorted JSON body, verified via X-Signature header
  singapay: {
    clientId: process.env.SINGAPAY_CLIENT_ID || '',
    clientSecret: process.env.SINGAPAY_CLIENT_SECRET || '',
    apiKey: process.env.SINGAPAY_API_KEY || '',          // X-PARTNER-ID
    webhookSecret: process.env.SINGAPAY_WEBHOOK_SECRET || '',
    mode: process.env.SINGAPAY_MODE || 'sandbox',        // sandbox | production | mock
    ipWhitelist: process.env.SINGAPAY_IP_WHITELIST || '', // comma-separated, empty = disabled
  },

  // Payment ID Prefix Config
  // Format: PREFIX-YYYYMMDD-RANDOMID  (or legacy short forms: RC+uniqid for SingaPay survey)
  prefixes: {
    BILL: process.env.PAYMENT_PREFIX_BILL || 'BILL',  // Faspay bill_no
    RC:   process.env.PAYMENT_PREFIX_RC   || 'RC',    // SingaPay reff_no (survey style)
    INV:  process.env.PAYMENT_PREFIX_INV  || 'INV',   // SingaPay invoice (GrapadiStrategix style)
    DSB:  process.env.PAYMENT_PREFIX_DSB  || 'DSB',   // SingaPay disbursement reference
  },
}

module.exports = config
