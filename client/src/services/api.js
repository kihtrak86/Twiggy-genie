const API_BASE = import.meta.env.VITE_API_URL?.replace(/\/$/, '') ?? '';
async function apiFetch(path, options = {}, token) {
    const headers = {
        'Content-Type': 'application/json',
        ...options.headers,
    };
    if (token) {
        headers.Authorization = `Bearer ${token}`;
    }
    const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        const msg = data?.error?.message ??
            `Request failed with status ${res.status}`;
        throw new Error(msg);
    }
    return data;
}
export const api = {
    signup: (payload) => apiFetch('/api/auth/signup', {
        method: 'POST',
        body: JSON.stringify(payload),
    }),
    login: (payload) => apiFetch('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify(payload),
    }),
    quickDemoToken: (payload) => apiFetch('/api/eval/token', {
        method: 'POST',
        body: JSON.stringify(payload),
    }),
    getProfile: (token) => apiFetch('/api/auth/me', {}, token),
    updateProfile: (token, payload) => apiFetch('/api/auth/me', { method: 'PATCH', body: JSON.stringify(payload) }, token),
    getCart: (token) => apiFetch('/api/cart', {}, token),
    updateCartItem: (token, dishId, quantity) => apiFetch(`/api/cart/items/${encodeURIComponent(dishId)}`, { method: 'PATCH', body: JSON.stringify({ quantity }) }, token),
    removeCartItem: (token, dishId) => apiFetch(`/api/cart/items/${encodeURIComponent(dishId)}`, { method: 'DELETE' }, token),
    clearCart: (token) => apiFetch('/api/cart', { method: 'DELETE' }, token),
    previewOrder: (token) => apiFetch('/api/orders/preview', { method: 'POST' }, token),
    listOrders: (token) => apiFetch('/api/orders', {}, token),
    trackOrder: (token, orderId) => apiFetch(`/api/orders/${encodeURIComponent(orderId)}`, {}, token),
    cancelOrder: (token, orderId, reason) => apiFetch(`/api/orders/${encodeURIComponent(orderId)}/cancel`, { method: 'POST', body: JSON.stringify({ reason }) }, token),
    listConversations: (token) => apiFetch('/api/chat/conversations', {}, token),
    createConversation: (token, title) => apiFetch('/api/chat/conversations', { method: 'POST', body: JSON.stringify({ title }) }, token),
    getConversation: (token, conversationId) => apiFetch(`/api/chat/conversations/${encodeURIComponent(conversationId)}`, {}, token),
    deleteConversation: (token, conversationId) => apiFetch(`/api/chat/conversations/${encodeURIComponent(conversationId)}`, { method: 'DELETE' }, token),
};
export async function streamChatMessage(token, conversationId, message, handlers) {
    const res = await fetch(`${API_BASE}/api/chat/conversations/${encodeURIComponent(conversationId)}/messages`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ message }),
    });
    if (!res.ok || !res.body) {
        const errBody = await res.json().catch(() => ({}));
        const msg = errBody?.error?.message ??
            `Stream request failed (${res.status})`;
        handlers.onError({ code: 'HTTP_ERROR', message: msg });
        return;
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    const dispatchEvent = (rawBlock) => {
        const lines = rawBlock.split('\n');
        let eventName = 'message';
        const dataLines = [];
        for (const line of lines) {
            if (line.startsWith('event:')) {
                eventName = line.slice('event:'.length).trim();
            }
            else if (line.startsWith('data:')) {
                dataLines.push(line.slice('data:'.length).trim());
            }
        }
        if (dataLines.length === 0)
            return;
        let payload;
        try {
            payload = JSON.parse(dataLines.join('\n'));
        }
        catch {
            return;
        }
        switch (eventName) {
            case 'tool_start':
                handlers.onToolStart(payload);
                break;
            case 'tool_result':
                handlers.onToolResult(payload);
                break;
            case 'token':
                handlers.onToken(payload.text ?? '');
                break;
            case 'cart_update':
                handlers.onCartUpdate(payload);
                break;
            case 'preview':
                handlers.onPreview(payload);
                break;
            case 'order':
                handlers.onOrder(payload);
                break;
            case 'done':
                handlers.onDone(payload);
                break;
            case 'error':
                handlers.onError(payload);
                break;
        }
    };
    while (true) {
        const { value, done } = await reader.read();
        if (done)
            break;
        buffer += decoder.decode(value, { stream: true });
        let sepIndex = buffer.indexOf('\n\n');
        while (sepIndex !== -1) {
            const block = buffer.slice(0, sepIndex).trim();
            buffer = buffer.slice(sepIndex + 2);
            if (block)
                dispatchEvent(block);
            sepIndex = buffer.indexOf('\n\n');
        }
    }
}

export async function streamOrderStatus(token, orderId, onUpdate, signal) {
    const res = await fetch(`${API_BASE}/api/orders/${encodeURIComponent(orderId)}/stream`, {
        method: 'GET',
        headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'text/event-stream',
        },
        signal,
    });
    if (!res.ok || !res.body)
        return;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    try {
        while (true) {
            const { value, done } = await reader.read();
            if (done)
                break;
            buffer += decoder.decode(value, { stream: true });
            let sep = buffer.indexOf('\n\n');
            while (sep !== -1) {
                const block = buffer.slice(0, sep).trim();
                buffer = buffer.slice(sep + 2);
                const dataLine = block.split('\n').find((l) => l.startsWith('data:'));
                if (dataLine) {
                    try {
                        const order = JSON.parse(dataLine.slice('data:'.length).trim());
                        onUpdate(order);
                    }
                    catch {
                        // ignore malformed chunk
                    }
                }
                sep = buffer.indexOf('\n\n');
            }
        }
    }
    catch {
        // stream aborted or closed
    }
}
