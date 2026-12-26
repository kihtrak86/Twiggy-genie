import { webcrypto } from 'node:crypto';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { Router } from 'express';
import { verifyBearerToken } from '../middleware/auth.middleware.js';
import { createTwiggyMcpServer } from './server.js';
if (!globalThis.crypto) {
    globalThis.crypto = webcrypto;
}
export const mcpRouter = Router();
async function authenticateMcpRequest(req, res) {
    try {
        return await verifyBearerToken(req.headers.authorization);
    }
    catch (err) {
        res.status(401).json({
            jsonrpc: '2.0',
            error: {
                code: -32001,
                message: err instanceof Error ? err.message : 'Unauthorized: valid Bearer token required',
            },
            id: null,
        });
        return null;
    }
}
mcpRouter.post('/', async (req, res) => {
    const user = await authenticateMcpRequest(req, res);
    if (!user)
        return;
    const mcpServer = createTwiggyMcpServer(user);
    const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
    });
    res.on('close', () => {
        void transport.close();
        void mcpServer.close();
    });
    try {
        await mcpServer.connect(transport);
        await transport.handleRequest(req, res, req.body);
    }
    catch (err) {
        console.error('MCP Streamable HTTP error:', err);
        if (!res.headersSent) {
            res.status(500).json({
                jsonrpc: '2.0',
                error: {
                    code: -32603,
                    message: 'Internal MCP server error',
                },
                id: null,
            });
        }
    }
});
mcpRouter.get('/', async (req, res) => {
    const user = await authenticateMcpRequest(req, res);
    if (!user)
        return;
    res.status(405).json({
        jsonrpc: '2.0',
        error: {
            code: -32000,
            message: 'Method not allowed on stateless Streamable HTTP MCP endpoint. Use POST /mcp.',
        },
        id: null,
    });
});
mcpRouter.delete('/', async (req, res) => {
    const user = await authenticateMcpRequest(req, res);
    if (!user)
        return;
    res.status(405).json({
        jsonrpc: '2.0',
        error: {
            code: -32000,
            message: 'Method not allowed on stateless Streamable HTTP MCP endpoint.',
        },
        id: null,
    });
});
