import { HttpAgent } from '@ag-ui/client'

import { BACKEND } from './api'

export function createChatAgent(authToken: string): HttpAgent {
  return new HttpAgent({
    url: `${BACKEND}/agent/chat`,
    headers: { Authorization: `Bearer ${authToken}` },
  })
}
