import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createTwiggyMcpServer } from './server.js';
/**
 * Connects an official MCP Client to the real Twiggy McpServer over InMemoryTransport.
 * This guarantees Genie Web App uses the exact same 8 MCP tools, Zod schemas,
 * error handling, and business logic as external Streamable HTTP MCP clients.
 */
export async function createInProcessMcpSession(user) {
    const mcpServer = createTwiggyMcpServer(user);
    const client = new Client({ name: 'twiggy-genie-agent', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await mcpServer.connect(serverTransport);
    await client.connect(clientTransport);
    return {
        client,
        close: async () => {
            await client.close();
            await mcpServer.close();
        },
    };
}
