import { passwordHash } from './auth.js'
let password = ''
process.stdin.setEncoding('utf8')
for await (const chunk of process.stdin) password += chunk
console.log('LOCAL_PASSWORD_HASH=' + (await passwordHash(password.replace(/\r?\n$/, ''))))
