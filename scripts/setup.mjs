import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

if (existsSync('.env')) {
  console.log('.env already exists, so nothing was changed.')
} else {
  const secret = randomBytes(32).toString('base64url')
  writeFileSync('.env', readFileSync('.env.example', 'utf8').replace('AUTH_SECRET=', `AUTH_SECRET=${secret}`))
  console.log('Created .env with a new secret.')
}
