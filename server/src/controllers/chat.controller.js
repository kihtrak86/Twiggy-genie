import { z } from 'zod';
import { createConversation, deleteConversation, getConversationWithMessages, listConversations, runGenieTurn, } from '../agent/genie.service.js';
import { AppError } from '../utils/errors.js';
const createConvSchema = z.object({
    title: z.string().min(1).max(120).optional(),
});
const sendMessageSchema = z.object({
    message: z.string().min(1).max(4000),
});
function writeSseEvent(res, event, data) {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
}
export async function handleCreateConversation(req, res, next) {
    try {
        const input = createConvSchema.parse(req.body ?? {});
        const conversation = await createConversation(req.user, input.title);
        res.status(201).json({ conversation });
    }
    catch (err) {
        next(err);
    }
}
export async function handleListConversations(req, res, next) {
    try {
        const conversations = await listConversations(req.user);
        res.status(200).json({ conversations });
    }
    catch (err) {
        next(err);
    }
}
export async function handleGetConversation(req, res, next) {
    try {
        const data = await getConversationWithMessages(req.user, req.params.conversationId);
        res.status(200).json(data);
    }
    catch (err) {
        next(err);
    }
}
export async function handleDeleteConversation(req, res, next) {
    try {
        await deleteConversation(req.user, req.params.conversationId);
        res.status(200).json({ deleted: true });
    }
    catch (err) {
        next(err);
    }
}
export async function handleSendMessageStream(req, res, next) {
    let input;
    try {
        input = sendMessageSchema.parse(req.body);
    }
    catch (err) {
        next(err);
        return;
    }
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();
    try {
        const result = await runGenieTurn(req.user, req.params.conversationId, input.message, {
            onToolStart: (trace) => writeSseEvent(res, 'tool_start', trace),
            onToolResult: (trace) => writeSseEvent(res, 'tool_result', trace),
            onToken: (text) => writeSseEvent(res, 'token', { text }),
            onCartUpdate: (cart) => writeSseEvent(res, 'cart_update', cart),
            onPreview: (preview) => writeSseEvent(res, 'preview', preview),
            onOrder: (order) => writeSseEvent(res, 'order', order),
        });
        writeSseEvent(res, 'done', {
            message_id: result.message.id,
            conversation_id: req.params.conversationId,
            tool_calls_count: result.tool_calls_count,
            latency_ms: result.latency_ms,
            usage: result.usage,
        });
    }
    catch (err) {
        if (!(err instanceof AppError)) {
            console.error('Unhandled SSE chat error:', err);
        }
        const code = err instanceof AppError ? err.code : 'AGENT_ERROR';
        const message = err instanceof AppError
            ? err.message
            : 'An unexpected internal error occurred while generating a response.';
        writeSseEvent(res, 'error', { code, message });
    }
    finally {
        res.end();
    }
}
export async function handleSendMessageSync(req, res, next) {
    try {
        const input = sendMessageSchema.parse(req.body);
        const result = await runGenieTurn(req.user, req.params.conversationId, input.message);
        res.status(200).json(result);
    }
    catch (err) {
        next(err);
    }
}
