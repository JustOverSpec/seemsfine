import { z } from 'zod'

export const serverVariables = {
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
} as const
