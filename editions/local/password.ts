import { randomBytes, scrypt } from 'node:crypto'

export const deriveKey = (password: string, salt: string) =>
  new Promise<Buffer>((resolve, reject) =>
    scrypt(password, salt, 64, { N: 131072, r: 8, p: 1, maxmem: 192 * 1024 * 1024 }, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  )
export async function passwordHash(password: string) {
  if (password.length < 12 || password.length > 512) throw new Error('Use 12–512 characters.')
  const salt = randomBytes(16).toString('hex')
  return salt + ':' + (await deriveKey(password, salt)).toString('hex')
}

// The wizard passes this standalone module as code and the password on stdin.
if (import.meta.main) {
  let password = ''
  process.stdin.setEncoding('utf8')
  for await (const chunk of process.stdin) password += chunk
  console.log('LOCAL_PASSWORD_HASH=' + (await passwordHash(password.replace(/\r?\n$/, ''))))
}
