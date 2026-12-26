import { GoogleGenAI } from '@google/genai';
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { createInProcessMcpSession } from '../mcp/inProcessClient.js';
import { ConversationModel, MessageModel, OrderConfirmationModel, OrderModel, } from '../models/index.js';
import { viewCart } from '../services/cart.service.js';
import { AppError, BadRequestError, NotFoundError } from '../utils/errors.js';
import { buildGenieSystemPrompt } from './systemPrompt.js';
const MAX_TOOL_ROUNDS = 8;
function resolveModelChain(primaryModel) {
    const rawFallbacks = process.env.GEMINI_FALLBACK_MODELS;
    const defaults = rawFallbacks !== undefined
        ? rawFallbacks.split(',').map((m) => m.trim()).filter(Boolean)
        : ['gemini-3.8-flash', 'gemini-2.5-flash', 'gemini-3.5-flash-lite'];
    return Array.from(new Set([primaryModel, ...defaults]));
}
function isDailyQuotaError(msg) {
    if (/PerDay|per day|retry in \d+h/i.test(msg))
        return true;
    const delayMatch = msg.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
    return delayMatch ? Number(delayMatch[1]) > 120 : false;
}
async function generateContentWithRetry(ai, params, maxRetries = 4) {
    const models = resolveModelChain(params.model);
    let lastError;
    for (let mIdx = 0; mIdx < models.length; mIdx++) {
        const currentModel = models[mIdx];
        const hasFallback = mIdx < models.length - 1;
        const config = currentModel.includes('2.5-flash')
            ? params.config
            : Object.fromEntries(Object.entries(params.config ?? {}).filter(([k]) => k !== 'thinkingConfig'));
        for (let attempt = 0; attempt <= maxRetries; attempt++) {
            try {
                return await ai.models.generateContent({ ...params, model: currentModel, config });
            }
            catch (err) {
                lastError = err;
                const status = err?.status;
                const causeCode = err?.cause?.code || err?.code || '';
                const msg = err instanceof Error ? err.message : String(err);
                const isRateLimit = status === 429 || /429|RESOURCE_EXHAUSTED|quota/i.test(msg);
                const isDailyQuota = isRateLimit && isDailyQuotaError(msg);
                const isModelUnavailable = status === 404 || /not found|not supported for generateContent/i.test(msg);
                const isTransientServer = [500, 502, 503, 504].includes(status) || /503|UNAVAILABLE|overloaded|high demand/i.test(msg);
                const isTransientNetwork = /fetch failed|other side closed|socket|ECONNRESET|ETIMEDOUT/i.test(msg)
                    || ['UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT', 'ECONNRESET', 'ETIMEDOUT'].includes(causeCode);
                if (isDailyQuota || isModelUnavailable) {
                    if (hasFallback) {
                        console.warn(`[Genie] Model ${currentModel} unavailable/daily-quota exhausted; falling back to ${models[mIdx + 1]}`);
                        break;
                    }
                    if (isDailyQuota) {
                        throw new AppError(429, 'GEMINI_QUOTA_EXHAUSTED', `Gemini daily quota exhausted for all configured models (${models.join(', ')}). Enable billing in Google AI Studio or switch to a key from another project.`);
                    }
                    throw err;
                }
                if ((!isRateLimit && !isTransientServer && !isTransientNetwork) || attempt === maxRetries) {
                    if (hasFallback && (isRateLimit || isTransientServer)) {
                        console.warn(`[Genie] Model ${currentModel} exhausted retries; falling back to ${models[mIdx + 1]}`);
                        break;
                    }
                    if (isRateLimit) {
                        throw new AppError(429, 'GEMINI_RATE_LIMITED', 'Gemini API rate limit exceeded. Please retry in a moment.');
                    }
                    throw err;
                }
                let waitMs;
                if (isRateLimit) {
                    const retryMatch = msg.match(/retry in (\d+(?:\.\d+)?)s/i);
                    waitMs = retryMatch
                        ? Math.min(35000, Math.ceil(Number(retryMatch[1]) * 1000) + 1000)
                        : (attempt + 1) * 12000;
                }
                else {
                    waitMs = Math.min(16000, 2000 * (2 ** attempt));
                }
                await new Promise((resolve) => setTimeout(resolve, waitMs));
            }
        }
    }
    throw lastError ?? new AppError(429, 'GEMINI_QUOTA_EXHAUSTED', 'Gemini retries exhausted across all configured models.');
}
/**
 * Guardrail against hallucinated action confirmations:
 * Ensures the assistant never claims an order was placed or cancelled
 * unless the corresponding MCP tool succeeded in this turn.
 */
export function enforceToolResultTruthfulness(text, toolTraces) {
    const placedOk = toolTraces.some((t) => t.name === 'place_order' && t.status === 'success');
    const cancelledOk = toolTraces.some((t) => t.name === 'cancel_order' && t.status === 'success');
    const addedOk = toolTraces.some((t) => t.name === 'add_to_cart' && t.status === 'success');
    const previewOk = toolTraces.some((t) => t.name === 'preview_order' && t.status === 'success');
    const claimsPlaced = !/\b(not|no|cannot|can't|couldn't|could not|unable to|haven't|hasn't|has not)\b[^.!?\n]{0,40}\b(placed|confirmed)\b/i.test(text)
        && /\b(order\s+(has been|is|was)\s+placed|successfully\s+placed(\s+your\s+order)?|your\s+order\s+(is\s+)?confirmed)\b/i.test(text);
    const claimsCancelled = !/\b(not|no|cannot|can't|couldn't|could not|unable to|haven't|hasn't|has not)\b[^.!?\n]{0,40}\bcancell?ed\b/i.test(text)
        && /\b(order\s+(has been|is|was)\s+cancell?ed|successfully\s+cancell?ed(\s+your\s+order)?)\b/i.test(text);
    const claimsAdded = !/\b(not|no|cannot|can't|couldn't|could not|unable to|haven't|hasn't|has not|would you like me to)\b[^.!?\n]{0,40}\b(added|updated)\b/i.test(text)
        && /\b((i've|i have|successfully)\s+added\b|added\s+[^.!?\n]{1,60}\s+to\s+your\s+cart|your\s+cart\s+(has been|is|was)\s+updated)\b/i.test(text);
    if (claimsPlaced && !placedOk) {
        const failedPlace = [...toolTraces].reverse().find((t) => t.name === 'place_order' && t.status === 'error');
        const reason = failedPlace?.result?.error?.message;
        return reason
            ? `I could not place your order: ${reason}`
            : 'No order has been placed yet. Please preview your cart and confirm explicitly before I place the order.';
    }
    if (claimsCancelled && !cancelledOk) {
        const failedCancel = [...toolTraces].reverse().find((t) => t.name === 'cancel_order' && t.status === 'error');
        const reason = failedCancel?.result?.error?.message;
        return reason
            ? `I could not cancel that order: ${reason}`
            : 'No order was cancelled because no cancellation request succeeded.';
    }
    if (claimsAdded && !addedOk) {
        const failedAdd = [...toolTraces].reverse().find((t) => t.name === 'add_to_cart' && t.status === 'error');
        const reason = failedAdd?.result?.error?.message;
        return reason
            ? `I could not update your cart: ${reason}`
            : 'Your cart was not updated because no cart change succeeded.';
    }
    const failedPreview = [...toolTraces].reverse().find((t) => t.name === 'preview_order' && t.status === 'error');
    if (failedPreview && !previewOk && /\b(confirmation\s+id|ready\s+to\s+place|preview\s+is\s+ready)\b/i.test(text)) {
        const reason = failedPreview?.result?.error?.message;
        return reason
            ? `I could not preview your order: ${reason}`
            : 'No order preview was created because the preview request failed.';
    }
    return text;
}
function toIso(val) {
    if (val instanceof Date)
        return val.toISOString();
    return val ? String(val) : new Date().toISOString();
}
function mapConversation(doc) {
    return {
        id: doc._id,
        user_id: doc.user_id,
        title: doc.title,
        created_at: toIso(doc.created_at),
        updated_at: toIso(doc.updated_at),
    };
}
function estimateGeminiCostUsd(promptTokens, outputTokens) {
    const cost = (promptTokens / 1_000_000) * 0.15 + (outputTokens / 1_000_000) * 0.6;
    return Number(cost.toFixed(6));
}
function sanitizeJsonSchemaForGemini(schema) {
    if (!schema || typeof schema !== 'object') {
        return { type: 'OBJECT', properties: {} };
    }
    const obj = schema;
    const cleaned = {};
    if (typeof obj.type === 'string')
        cleaned.type = obj.type.toUpperCase();
    if (typeof obj.description === 'string')
        cleaned.description = obj.description;
    if (Array.isArray(obj.enum))
        cleaned.enum = obj.enum;
    if (Array.isArray(obj.required))
        cleaned.required = obj.required;
    if (obj.properties && typeof obj.properties === 'object') {
        const props = {};
        for (const [key, val] of Object.entries(obj.properties)) {
            props[key] = sanitizeJsonSchemaForGemini(val);
        }
        cleaned.properties = props;
    }
    if (obj.items && typeof obj.items === 'object') {
        cleaned.items = sanitizeJsonSchemaForGemini(obj.items);
    }
    return cleaned;
}
export function getIstMealContext(now = new Date()) {
    const istMs = now.getTime() + 5.5 * 60 * 60 * 1000;
    const istDate = new Date(istMs);
    const hour = istDate.getUTCHours();
    const hh = String(hour).padStart(2, '0');
    const mm = String(istDate.getUTCMinutes()).padStart(2, '0');
    let slot = 'Dinner';
    if (hour >= 6 && hour < 11)
        slot = 'Breakfast';
    else if (hour >= 11 && hour < 16)
        slot = 'Lunch';
    else if (hour >= 16 && hour < 19)
        slot = 'Evening Snacks';
    else if (hour >= 19 && hour < 23)
        slot = 'Dinner';
    else
        slot = 'Late Night';
    return `${hh}:${mm} IST (${slot})`;
}
export async function buildLiveStateContext(user) {
    const [cart, pending, recentOrders] = await Promise.all([
        viewCart(user),
        OrderConfirmationModel.findOne({
            user_id: user.id,
            status: 'PENDING',
            expires_at: { $gt: new Date().toISOString() },
        })
            .sort({ created_at: -1 })
            .select('_id cart_version total_amount requires_high_value_approval expires_at')
            .lean(),
        OrderModel.find({ user_id: user.id })
            .sort({ placed_at: -1 })
            .limit(10)
            .select('_id restaurant_id status total_amount placed_at items')
            .lean(),
    ]);
    const latestOrderDoc = recentOrders[0] ?? null;
    const completedOrders = recentOrders.filter((o) => o.status !== 'CANCELLED');
    const dishCounts = new Map();
    for (const ord of completedOrders) {
        for (const item of ord.items ?? []) {
            const key = item.dish_id;
            const prev = dishCounts.get(key) ?? {
                dish_id: item.dish_id,
                dish_name: item.dish_name,
                restaurant_id: ord.restaurant_id,
                count: 0,
            };
            prev.count += item.quantity ?? 1;
            dishCounts.set(key, prev);
        }
    }
    const topUsuals = Array.from(dishCounts.values())
        .sort((a, b) => b.count - a.count)
        .slice(0, 3);
    const usualsSummary = topUsuals.length > 0
        ? topUsuals.map((u) => `${u.dish_name} [${u.dish_id}] from ${u.restaurant_id} (ordered ${u.count}x)`).join('; ')
        : 'No past orders yet';
    const cartSummary = cart.items.length === 0
        ? 'Empty'
        : `${cart.restaurant?.name ?? ''} (${cart.restaurant?.id ?? ''}): ` +
            cart.items.map((i) => `${i.name} [${i.dish_id}] x${i.quantity} (₹${i.line_total})`).join(', ') +
            ` | Total: ₹${cart.pricing.total_amount.toFixed(2)} | cart_version=${cart.version}`;
    const confSummary = pending && pending.cart_version === cart.version
        ? `ACTIVE confirmation_id=${pending._id}, total=₹${pending.total_amount.toFixed(2)}, requires_high_value_approval=${pending.requires_high_value_approval}`
        : 'None (call preview_order before place_order)';
    const orderSummary = latestOrderDoc
        ? `order_id=${latestOrderDoc._id}, status=${latestOrderDoc.status}, total=₹${Number(latestOrderDoc.total_amount).toFixed(2)}`
        : 'None';
    const mealContext = getIstMealContext();
    return {
        liveState: `[Live Backend State]\n- Current Local Time: ${mealContext}\n- Current Cart: ${cartSummary}\n- Active Order Confirmation: ${confSummary}\n- Latest Order: ${orderSummary}\n- Order History / Usuals: ${usualsSummary}`,
        cart,
    };
}
export async function createConversation(user, title = 'New Order Chat') {
    const id = `CONV-${crypto.randomUUID()}`;
    const cleanTitle = title.trim().slice(0, 120) || 'New Order Chat';
    const created = await ConversationModel.create({
        _id: id,
        user_id: user.id,
        title: cleanTitle,
    });
    return mapConversation(created.toObject());
}
export async function listConversations(user) {
    const docs = await ConversationModel.find({ user_id: user.id })
        .sort({ updated_at: -1 })
        .lean();
    return docs.map(mapConversation);
}
export async function getConversationWithMessages(user, conversationId) {
    // Fetch conversation metadata and messages in parallel to save an Atlas round-trip
    const [conv, rows] = await Promise.all([
        ConversationModel.findOne({
            _id: conversationId,
            user_id: user.id,
        }).lean(),
        MessageModel.find({ conversation_id: conversationId })
            .sort({ created_at: 1 })
            .lean(),
    ]);
    if (!conv) {
        throw new NotFoundError(`Conversation '${conversationId}' not found`, 'CONVERSATION_NOT_FOUND');
    }
    const messages = rows.map((r) => ({
        id: r._id,
        conversation_id: r.conversation_id,
        role: r.role,
        content: r.content,
        tool_traces: (r.tool_traces ?? []).map((t) => ({ ...t, args: t.args && typeof t.args === 'object' ? t.args : {} })),
        preview_data: r.preview_data ?? null,
        order_data: r.order_data ?? null,
        created_at: r.created_at,
    }));
    return { conversation: mapConversation(conv), messages };
}
export async function deleteConversation(user, conversationId) {
    const deleted = await ConversationModel.findOneAndDelete({
        _id: conversationId,
        user_id: user.id,
    });
    if (!deleted) {
        throw new NotFoundError(`Conversation '${conversationId}' not found`, 'CONVERSATION_NOT_FOUND');
    }
    await MessageModel.deleteMany({ conversation_id: conversationId });
}
export async function runGenieTurn(user, conversationId, userMessageText, callbacks = {}, deps = {}) {
    const startedAt = Date.now();
    const trimmed = userMessageText.trim();
    if (!trimmed) {
        throw new BadRequestError('Message content cannot be empty', 'EMPTY_MESSAGE');
    }
    const apiKey = process.env.GEMINI_API_KEY || env.GEMINI_API_KEY;
    if (!deps.aiClient && !apiKey) {
        throw new BadRequestError('GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY to .env and restart the server.', 'MISSING_GEMINI_API_KEY');
    }
    // Load conversation history, live cart/confirmation/order state, and MCP session in parallel
    const [{ conversation, messages: historyMessages }, { liveState, cart: initialCart }, mcpSession] = await Promise.all([
        getConversationWithMessages(user, conversationId),
        buildLiveStateContext(user),
        createInProcessMcpSession(user),
    ]);
    const userMsgId = crypto.randomUUID();
    const userMsgTime = new Date().toISOString();
    // Persist user message (and auto-title if first turn) in parallel without blocking MCP setup
    const persistPromises = [
        MessageModel.create({
            _id: userMsgId,
            conversation_id: conversationId,
            role: 'user',
            content: trimmed,
            tool_traces: [],
            preview_data: null,
            order_data: null,
            created_at: userMsgTime,
        }),
    ];
    if (historyMessages.length === 0 && conversation.title === 'New Order Chat') {
        const autoTitle = trimmed.length > 52 ? `${trimmed.slice(0, 49)}...` : trimmed;
        persistPromises.push(ConversationModel.updateOne({ _id: conversationId }, { $set: { title: autoTitle } }));
    }
    const toolTraces = [];
    let latestPreview = null;
    let latestOrder = null;
    let latestCart = initialCart;
    let cartStale = false;
    let totalPromptTokens = 0;
    let totalOutputTokens = 0;
    try {
        const [{ tools: mcpTools }] = await Promise.all([
            mcpSession.client.listTools(),
            ...persistPromises,
        ]);
        const functionDeclarations = mcpTools.map((tool) => ({
            name: tool.name,
            description: tool.description ?? '',
            parameters: sanitizeJsonSchemaForGemini(tool.inputSchema),
        }));
        const ai = deps.aiClient ?? new GoogleGenAI({ apiKey });
        const model = process.env.GEMINI_MODEL || env.GEMINI_MODEL;
        const systemInstruction = buildGenieSystemPrompt(user);
        const recentHistory = historyMessages.slice(-16);
        const contents = recentHistory.map((msg) => ({
            role: msg.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: msg.content }],
        }));
        contents.push({
            role: 'user',
            parts: [{ text: `${trimmed}\n\n${liveState}` }],
        });
        // Disable excessive hidden thinking latency on Flash models unless overridden by env
        const rawBudget = process.env.GEMINI_THINKING_BUDGET;
        const thinkingBudget = rawBudget !== undefined ? Number(rawBudget) : 0;
        const includeThinkingConfig = Number.isFinite(thinkingBudget) && thinkingBudget >= 0 && model.includes('2.5-flash');
        let finalAssistantText = '';
        for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
            const response = await generateContentWithRetry(ai, {
                model,
                contents,
                config: {
                    systemInstruction,
                    temperature: 0.2,
                    tools: [{ functionDeclarations }],
                    ...(includeThinkingConfig ? { thinkingConfig: { thinkingBudget } } : {}),
                },
            });
            totalPromptTokens += response.usageMetadata?.promptTokenCount ?? 0;
            totalOutputTokens += response.usageMetadata?.candidatesTokenCount ?? 0;
            const candidate = response.candidates?.[0];
            const modelParts = candidate?.content?.parts ?? [];
            const functionCalls = response.functionCalls ?? [];
            if (functionCalls.length === 0) {
                const rawReply =
                    response.text?.trim() ||
                        modelParts
                            .map((p) => ('text' in p && typeof p.text === 'string' ? p.text : ''))
                            .join('')
                            .trim() ||
                        'How can I help with your food order?';
                finalAssistantText = enforceToolResultTruthfulness(rawReply, toolTraces);
                const chunks = finalAssistantText.match(/.{1,48}(\s|$)|\S+/g) ?? [finalAssistantText];
                for (const chunk of chunks) {
                    callbacks.onToken?.(chunk);
                }
                break;
            }
            contents.push({
                role: 'model',
                parts: modelParts,
            });
            const toolResponseParts = [];
            for (const call of functionCalls) {
                const toolName = call.name ?? '';
                const toolArgs = (call.args ?? {});
                const traceId = crypto.randomUUID();
                const toolStart = Date.now();
                callbacks.onToolStart?.({ id: traceId, name: toolName, args: toolArgs });
                let parsedResult;
                let isError = false;
                try {
                    const mcpResult = await mcpSession.client.callTool({
                        name: toolName,
                        arguments: toolArgs,
                    });
                    isError = mcpResult.isError === true;
                    const textPart = mcpResult.content[0]?.text ?? '{}';
                    try {
                        parsedResult = JSON.parse(textPart);
                    }
                    catch {
                        parsedResult = { raw: textPart };
                    }
                }
                catch (err) {
                    isError = true;
                    parsedResult = {
                        error: {
                            code: 'TOOL_EXECUTION_ERROR',
                            message: err instanceof Error ? err.message : 'Tool execution failed',
                        },
                    };
                }
                const trace = {
                    id: traceId,
                    name: toolName,
                    args: toolArgs,
                    status: isError ? 'error' : 'success',
                    result: parsedResult,
                    duration_ms: Date.now() - toolStart,
                };
                toolTraces.push(trace);
                callbacks.onToolResult?.(trace);
                if (!isError) {
                    if (toolName === 'preview_order') {
                        latestPreview = parsedResult;
                        callbacks.onPreview?.(latestPreview);
                    }
                    else if (toolName === 'place_order' ||
                        toolName === 'track_order' ||
                        toolName === 'cancel_order') {
                        latestOrder = parsedResult;
                        callbacks.onOrder?.(latestOrder);
                        if (toolName === 'place_order') {
                            cartStale = true;
                        }
                    }
                    // Reuse returned CartSummary directly instead of making redundant Atlas round-trips
                    if (toolName === 'add_to_cart' || toolName === 'view_cart') {
                        latestCart = parsedResult;
                        cartStale = false;
                        callbacks.onCartUpdate?.(latestCart);
                    }
                }
                toolResponseParts.push({
                    functionResponse: {
                        name: toolName,
                        response: isError ? { error: parsedResult } : { result: parsedResult },
                    },
                });
            }
            contents.push({
                role: 'user',
                parts: toolResponseParts,
            });
        }
        if (!finalAssistantText) {
            const lastGuardrailErr = [...toolTraces]
                .reverse()
                .find((t) => t.status === 'error' && t.result && typeof t.result === 'object');
            const errObj = lastGuardrailErr?.result?.error;
            if (errObj?.message) {
                finalAssistantText = `${errObj.message} Please let me know if you'd like to adjust your quantity, budget, or try another option.`;
            }
            else {
                try {
                    const summaryRes = await generateContentWithRetry(ai, {
                        model,
                        contents: [
                            ...contents,
                            {
                                role: 'user',
                                parts: [{ text: 'Stop calling tools and answer the user concisely using the tool results above. If the estimated total exceeds their budget or ₹2,000, state the estimated total and ask for explicit confirmation or a budget/quantity change.' }],
                            },
                        ],
                        config: {
                            systemInstruction,
                            temperature: 0.2,
                            ...(includeThinkingConfig ? { thinkingConfig: { thinkingBudget } } : {}),
                        },
                    });
                    totalPromptTokens += summaryRes.usageMetadata?.promptTokenCount ?? 0;
                    totalOutputTokens += summaryRes.usageMetadata?.candidatesTokenCount ?? 0;
                    finalAssistantText = enforceToolResultTruthfulness(summaryRes.text?.trim() || '', toolTraces);
                }
                catch {
                    finalAssistantText = '';
                }
                if (!finalAssistantText) {
                    finalAssistantText = 'I gathered the latest details from Twiggy. Would you like me to preview or update your cart?';
                }
            }
            callbacks.onToken?.(finalAssistantText);
        }
        const assistantMsgId = crypto.randomUUID();
        const assistantTime = new Date().toISOString();
        const [, , refreshedCart] = await Promise.all([
            MessageModel.create({
                _id: assistantMsgId,
                conversation_id: conversationId,
                role: 'assistant',
                content: finalAssistantText,
                tool_traces: toolTraces,
                preview_data: latestPreview,
                order_data: latestOrder,
                created_at: assistantTime,
            }),
            ConversationModel.updateOne({ _id: conversationId }, { $set: { updated_at: new Date() } }),
            cartStale ? viewCart(user) : Promise.resolve(latestCart),
        ]);
        latestCart = refreshedCart;
        callbacks.onCartUpdate?.(latestCart);
        return {
            message: {
                id: assistantMsgId,
                conversation_id: conversationId,
                role: 'assistant',
                content: finalAssistantText,
                tool_traces: toolTraces,
                preview_data: latestPreview,
                order_data: latestOrder,
                created_at: assistantTime,
            },
            cart: latestCart,
            tool_calls_count: toolTraces.length,
            latency_ms: Date.now() - startedAt,
            usage: {
                prompt_tokens: totalPromptTokens,
                output_tokens: totalOutputTokens,
                total_tokens: totalPromptTokens + totalOutputTokens,
                estimated_cost_usd: estimateGeminiCostUsd(totalPromptTokens, totalOutputTokens),
            },
        };
    }
    finally {
        await mcpSession.close();
    }
}
