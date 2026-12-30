import { hashOf, newToken } from './people.ts'

const token = newToken()
console.log(`token (give it to the person, it is shown once): ${token}`)
console.log(`tokenSha256 (for the config):                    ${hashOf(token)}`)
