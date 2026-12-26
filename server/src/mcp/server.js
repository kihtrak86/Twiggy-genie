import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { registerTwiggyMcpTools } from './tools.js';
export function createTwiggyMcpServer(user) {
    const server = new McpServer({
        name: 'twiggy-genie-mcp',
        version: '1.0.0',
    });
    registerTwiggyMcpTools(server, user);
    return server;
}
