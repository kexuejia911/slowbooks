import { site } from '../../server/site.ts'
import type { Identity } from '../../server/http.ts'
import { createRemoteJWKSet, jwtVerify } from 'jose'
export function auth(env: NodeJS.ProcessEnv, keys?: CryptoKey): Identity {
  const mode = 'cloudflare'

  const issuer = env.CF_TEAM_DOMAIN?.replace(/\/$/, '')
  const audience = env.CF_AUD?.trim(),
    email = env.CF_EMAIL?.trim().toLowerCase()
  if (!issuer || !/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer) || !audience || !email)
    throw new Error('Configure CF_TEAM_DOMAIN, CF_AUD and CF_EMAIL. See README.')
  const jwks = keys ?? createRemoteJWKSet(new URL(issuer + '/cdn-cgi/access/certs'))
  return {
    mode,
    site: site(env, mode),
    async authorize({ req, json }) {
      const token = req.headers['cf-access-jwt-assertion']
      if (typeof token !== 'string' || !token) return json(403, { error: 'access' })
      try {
        const { payload } = await jwtVerify(
          token,
          typeof jwks === 'function' ? jwks : async () => jwks,
          {
            issuer,
            audience,
            algorithms: ['RS256'],
            requiredClaims: ['exp', 'email'],
          },
        )
        if (typeof payload.email === 'string' && payload.email.toLowerCase() === email) return true
      } catch {}
      return json(403, { error: 'access' })
    },
  }
}
