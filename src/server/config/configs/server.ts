import { z } from 'zod'

export const serverVariables = {
  FINE_SERVER_SILENT_STARTUP: {
    name: 'serverSilentStartup',
    schema: z
      .stringbool({ truthy: ['true'], falsy: ['false'], case: 'sensitive' })
      .prefault('true')
      .describe('Suppress the configuration report and startup messages on stderr without disabling application logs.'),
  },
  FINE_SERVER_LISTEN_IP: {
    name: 'serverListenIp',
    schema: z
      .union([z.ipv4(), z.ipv6()])
      .prefault('0.0.0.0')
      .describe('IPv4 or IPv6 address to bind. Use 127.0.0.1 for local access only.'),
  },
  FINE_SERVER_LISTEN_PORT: {
    name: 'serverListenPort',
    schema: z.coerce
      .number()
      .int()
      .min(1)
      .max(65535)
      .prefault('3000')
      .describe('TCP port on which the HTTP server listens (1–65535).'),
  },
  FINE_SERVER_LOG_LIBRARY: {
    name: 'serverLogLibrary',
    schema: z.enum(['pino', 'evlog', 'logtape']).prefault('logtape').describe('Logging backend used by the server.'),
  },
  FINE_SERVER_LOG_FORMAT: {
    name: 'serverLogFormat',
    schema: z.enum(['json', 'pretty']).prefault('json').describe('Output format for application logs.'),
  },
  FINE_SERVER_LOG_LEVEL: {
    name: 'serverLogLevel',
    schema: z
      .enum(['trace', 'debug', 'info', 'warn', 'error', 'fatal', 'silent'])
      .prefault('info')
      .describe('Minimum application log level. Use silent to disable logging.'),
  },
} as const
